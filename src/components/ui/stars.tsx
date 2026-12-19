/** Note sur 5 en étoiles (avis, fiche Google). Partagée depuis la v0.620 (ARC-09). */
export const Stars = ({ n }: { n: number }) => (
  <span className="whitespace-nowrap text-warning" aria-label={`${n} étoile${n > 1 ? "s" : ""} sur 5`} title={`${n}/5`}>
    {"★".repeat(n)}
    <span className="text-muted/40">{"★".repeat(5 - n)}</span>
  </span>
);
