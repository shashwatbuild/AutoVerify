import { useLanguage } from "./i18n";

/** A detector score, never an accuracy guarantee or permission to clear a vehicle. */
export default function ModelConfidence({ score, needsReview = false }: { score: number; needsReview?: boolean }) {
  const { t } = useLanguage();
  const known = Number.isFinite(score) && score >= 0 && score <= 1;
  const review = !known || score < .9 || needsReview;
  return <span className={`model-confidence ${review ? "needs-review" : ""}`}>
    <span>{t("Model confidence")}: <b>{known ? `${(Math.floor(score * 1000) / 10).toFixed(1)}%` : t("Unavailable")}</b></span>
    {review && <em>{t("Human review required")}</em>}
  </span>;
}
