export const Stars = ({ n }: { n: number }) => (
  <span className="whitespace-nowrap text-warning" aria-label={`${n} étoile${n > 1 ? "s" : ""} sur 5`} title={`${n}/5`}>
    {"★".repeat(n)}<span className="text-muted/40">{"★".repeat(5 - n)}</span>
  </span>
);
export const frDay = (iso: string) => new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).format(new Date(`${iso}T12:00:00Z`));
export const fr1 = (v: string | null) => (v === null ? "Donnée manquante" : v.replace(".", ","));
