/** « Max F. » : prénom et initiale du nom, lisible de loin et rien de plus. */
export function shortPersonName(first: string, last: string | null | undefined): string {
  const f = first.trim(),
    l = (last ?? "").trim();
  return l ? `${f} ${l.charAt(0).toUpperCase()}.` : f;
}

/**
 * Noms affichés à l'équipe. Deux « Max F. » ne se distinguaient ni sur la tablette ni sur les relevés signés : les
 * homonymes, et eux seuls, ont leur nom en entier (C01-155).
 */
export function personNames(rows: readonly { id: string; first: string; last: string | null }[]): Map<string, string> {
  const key = (r: { first: string; last: string | null }) => shortPersonName(r.first, r.last).toLocaleLowerCase("fr");
  const count = new Map<string, number>();
  for (const r of rows) count.set(key(r), (count.get(key(r)) ?? 0) + 1);
  return new Map(
    rows.map((r) => [
      r.id,
      count.get(key(r))! > 1 ? `${r.first.trim()} ${(r.last ?? "").trim()}`.trim() : shortPersonName(r.first, r.last),
    ]),
  );
}
