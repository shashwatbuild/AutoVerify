"""Private evidence storage (local filesystem, outside any static route).

Objects are reachable only through the authorised evidence endpoint. Swap this class for a
Supabase/GCS/S3 private-bucket adapter in deployment; the interface stays the same.
"""
from __future__ import annotations

import hashlib
import json
import os
import threading
import sqlite3
import uuid
from contextlib import contextmanager
from pathlib import Path
from typing import Optional

from .config import repo_root

_lock = threading.RLock()
_connections = threading.local()


def data_dir() -> Path:
    d = Path(os.environ.get("PS03_DATA_DIR") or (repo_root() / "services" / "inspection" / "var"))
    d.mkdir(parents=True, exist_ok=True)
    return d


class PrivateStorage:
    def __init__(self, root: Optional[Path] = None):
        self.root = (root or data_dir()) / "evidence"
        self.root.mkdir(parents=True, exist_ok=True)

    def _safe(self, key: str) -> Path:
        p = (self.root / key).resolve()
        if self.root.resolve() not in p.parents:
            raise ValueError("invalid storage key")
        return p

    def put(self, key: str, data: bytes) -> tuple[str, int]:
        p = self._safe(key)
        p.parent.mkdir(parents=True, exist_ok=True)
        tmp = p.with_name(p.name + "." + uuid.uuid4().hex + ".part")
        with tmp.open("wb") as out:
            out.write(data)
            out.flush()
            os.fsync(out.fileno())
        tmp.replace(p)
        return hashlib.sha256(data).hexdigest(), len(data)

    def put_stream(self, key: str, fileobj, max_bytes: int) -> tuple[str, int]:
        """Stream to disk while hashing. Raises ValueError('too_large') past max_bytes."""
        p = self._safe(key)
        p.parent.mkdir(parents=True, exist_ok=True)
        tmp = p.with_name(p.name + "." + uuid.uuid4().hex + ".part")
        h, n = hashlib.sha256(), 0
        with tmp.open("wb") as out:
            while chunk := fileobj.read(1024 * 1024):
                n += len(chunk)
                if n > max_bytes:
                    out.close()
                    tmp.unlink(missing_ok=True)
                    raise ValueError("too_large")
                h.update(chunk)
                out.write(chunk)
            out.flush()
            os.fsync(out.fileno())
        tmp.replace(p)
        return h.hexdigest(), n

    def path(self, key: str) -> Path:
        return self._safe(key)

    def exists(self, key: str) -> bool:
        return self._safe(key).exists()


class JsonStore:
    """SQLite document store; old class name is retained for adapter compatibility.

    WAL and BEGIN IMMEDIATE provide process-safe transactions on ONE persistent host.
    Legacy JSON documents are imported once, transactionally; deleted rows never resurrect.
    This is not a multi-host database. Mount PS03_DATA_DIR on durable storage for deployment.
    """

    def __init__(self, root: Optional[Path] = None):
        self.base = (root or data_dir()).resolve()
        self.root = self.base / "docs"
        self.root.mkdir(parents=True, exist_ok=True)
        self.path = self.base / "inspection.sqlite3"
        conn = self.connection()
        conn.execute("CREATE TABLE IF NOT EXISTS documents (collection TEXT, id TEXT, body TEXT NOT NULL, PRIMARY KEY(collection,id))")
        conn.execute("CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT)")
        with self.transaction():
            if not conn.execute("SELECT 1 FROM metadata WHERE key='json_migration_v1'").fetchone():
                for file in sorted(self.root.glob("*/*.json")):
                    self._validate(file.parent.name, file.stem)
                    body = json.loads(file.read_text())
                    conn.execute("INSERT OR IGNORE INTO documents VALUES (?,?,?)", (file.parent.name, file.stem, json.dumps(body)))
                conn.execute("INSERT INTO metadata VALUES ('json_migration_v1','complete')")

    def connection(self):
        if not hasattr(_connections, "by_path"):
            _connections.by_path = {}
        key = str(self.path)
        if key not in _connections.by_path:
            conn = sqlite3.connect(key, timeout=30, isolation_level=None)
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("PRAGMA synchronous=FULL")
            _connections.by_path[key] = conn
        return _connections.by_path[key]

    @staticmethod
    def _validate(coll, doc_id="_"):
        for value in (coll, doc_id):
            if not value or value in (".", "..") or any(not (c.isalnum() or c in "-_.") for c in value):
                raise ValueError("invalid collection or document id")

    @contextmanager
    def transaction(self):
        conn = self.connection()
        nested = conn.in_transaction
        if not nested:
            conn.execute("BEGIN IMMEDIATE")
        try:
            yield self
            if not nested:
                conn.execute("COMMIT")
        except BaseException:
            if not nested:
                conn.execute("ROLLBACK")
            raise

    def get(self, coll: str, doc_id: str) -> Optional[dict]:
        try:
            self._validate(coll, doc_id)
        except ValueError:
            return None
        row = self.connection().execute("SELECT body FROM documents WHERE collection=? AND id=?", (coll, doc_id)).fetchone()
        return json.loads(row[0]) if row else None

    def put(self, coll: str, doc_id: str, doc: dict) -> None:
        self._validate(coll, doc_id)
        with self.transaction():
            self.connection().execute("INSERT INTO documents VALUES (?,?,?) ON CONFLICT(collection,id) DO UPDATE SET body=excluded.body",
                                      (coll, doc_id, json.dumps(doc, default=str)))

    def delete(self, coll: str, doc_id: str) -> None:
        try:
            self._validate(coll, doc_id)
        except ValueError:
            return
        with self.transaction():
            self.connection().execute("DELETE FROM documents WHERE collection=? AND id=?", (coll, doc_id))

    def list(self, coll: str) -> list[dict]:
        self._validate(coll)
        return [json.loads(r[0]) for r in self.connection().execute("SELECT body FROM documents WHERE collection=? ORDER BY id", (coll,))]

    def compare_and_set(self, coll, doc_id, expected, updates):
        with self.transaction():
            doc = self.get(coll, doc_id)
            if doc is None or any(doc.get(k) != v for k, v in expected.items()):
                return None
            doc.update(updates)
            self.put(coll, doc_id, doc)
            return doc

    def backup(self, target: Path):
        target = Path(target).resolve()
        if target == self.path:
            raise ValueError("backup must use a different path")
        target.parent.mkdir(parents=True, exist_ok=True)
        with sqlite3.connect(target) as other:
            self.connection().backup(other)
