"""Local backup, restore, or retention preview. Never changes a remote service."""
import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services" / "inspection"))
from app.storage import JsonStore, PrivateStorage
from app import maintenance

ap = argparse.ArgumentParser(description=__doc__)
sub = ap.add_subparsers(dest="action", required=True)
b = sub.add_parser("backup"); b.add_argument("target", type=Path)
r = sub.add_parser("restore"); r.add_argument("source", type=Path); r.add_argument("target", type=Path)
t = sub.add_parser("retention"); t.add_argument("--days", type=int, required=True); t.add_argument("--apply", action="store_true")
args = ap.parse_args()
if args.action == "restore": maintenance.restore(args.source, args.target)
elif args.action == "backup": maintenance.backup(JsonStore(), PrivateStorage(), args.target)
else: print(maintenance.retention(JsonStore(), PrivateStorage(), args.days, args.apply))
