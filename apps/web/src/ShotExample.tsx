import { useEffect, useState } from "react";
import { SHOT_EXAMPLES, SHOT_IMAGE_META, isShotExampleReady, warmShotExample } from "./shotExamples";
import { useLanguage } from "./i18n";
export function ShotExample({ code, title }: { code: string; title: string }) {
  const { t } = useLanguage();
  const [ready, setReady] = useState(isShotExampleReady(code));
  const [failed, setFailed] = useState(false);
  const meta = SHOT_IMAGE_META[code];
  useEffect(() => { let live = true; setFailed(false); setReady(isShotExampleReady(code)); void warmShotExample(code).then(() => { if (live) setReady(isShotExampleReady(code)); }); return () => { live = false; }; }, [code]);
  return <div className={`brief-image-frame ${ready ? "is-ready" : ""}`} style={{ aspectRatio: `${meta?.width ?? 4} / ${meta?.height ?? 3}`, backgroundImage: meta ? `url("${meta.placeholder}")` : undefined }}>
    {!failed && <img src={SHOT_EXAMPLES[code]} width={meta?.width} height={meta?.height} alt={`${t("Example angle")}: ${title}`} decoding="async" fetchPriority="high" onLoad={() => setReady(true)} onError={() => setFailed(true)} />}
    {failed && <span className="brief-image-note">{t("Example image unavailable. Follow the instructions below.")}</span>}
  </div>;
}
