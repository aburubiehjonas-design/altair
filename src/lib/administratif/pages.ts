/** Tranche d'une longue liste. Une page inconnue, négative ou au-delà de la fin ramène à la plus proche : jamais d'écran vide. */
export function pageOf<T>(rows: readonly T[], raw: unknown, per: number) {
  const pages = Math.max(1, Math.ceil(rows.length / per));
  const page = Math.min(pages, Math.max(1, Math.trunc(Number(raw)) || 1));
  return { page, pages, rows: rows.slice((page - 1) * per, page * per) };
}
