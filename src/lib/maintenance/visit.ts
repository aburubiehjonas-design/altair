/** Message après un passage noté : il dit aussi quand rien ne préviendra du prochain entretien (C06-188). */
export function visitMessage(rows: readonly { kind: string; nextDueOn: string | null }[]): string {
  const silent = rows.filter((r) => r.kind !== "curative" && !r.nextDueOn).length;
  if (rows.length > 1)
    return `Passage noté pour ${rows.length} équipements.${silent ? ` Aucun prochain entretien prévu pour ${silent} d'entre eux : indiquez leur périodicité sur leur fiche.` : ""}`;
  const next = rows[0]?.nextDueOn;
  if (next) return `Intervention enregistrée. Prochain entretien le ${next.split("-").reverse().join("/")}.`;
  return silent
    ? "Intervention enregistrée. Aucun prochain entretien prévu : indiquez la périodicité sur la fiche."
    : "Intervention enregistrée.";
}
