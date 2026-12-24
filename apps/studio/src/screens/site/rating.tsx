import { useI18n } from "../../i18n";

/** A rating of 1 to 5 as stars. */
export function Rating({ value }: { value: number }) {
  const { t } = useI18n();
  return (
    <span role="img" aria-label={t.feedback.rating(value)} className="tracking-wide">
      {"★".repeat(value)}
      <span className="text-ink-soft/50">{"★".repeat(5 - value)}</span>
    </span>
  );
}
