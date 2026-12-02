/**
 * Garde des mois clos (FIN-004), sans dépendance vers le calcul du résultat : importable depuis tout service d'écriture.
 */
import { and, eq, gte, lte } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";

export class PeriodClosedError extends Error { override name = "PeriodClosedError"; }

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function monthBounds(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}
export const monthLabel = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const s = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" });
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/** Mois clos d'un établissement qui touchent la plage (jours inclus, AAAA-MM-JJ). Interne : l'appelant a vérifié les droits. */
export async function closedMonthsIn(dbx: DB, organizationId: string, establishmentId: string, from: string, to: string): Promise<string[]> {
  if (!DAY.test(from) || !DAY.test(to)) return [];
  const [a, b] = from <= to ? [from, to] : [to, from];
  const C = schema.periodCloses;
  const rows = await dbx.select({ month: C.month }).from(C)
    .where(and(eq(C.organizationId, organizationId), eq(C.establishmentId, establishmentId), gte(C.month, a.slice(0, 7)), lte(C.month, b.slice(0, 7)))).orderBy(C.month);
  return rows.map((r) => r.month);
}

/**
 * Refuse une écriture datée dans un mois clos. `range` : un jour, ou une plage (un contrat qui court sans fin passe
 * « 9999-12-31 »). `toError` permet de lever l'erreur du module appelant, pour que son écran affiche le message.
 */
export async function assertPeriodOpen(dbx: DB, organizationId: string, establishmentId: string, range: string | { from: string; to: string },
  toError: (message: string) => Error = (m) => new PeriodClosedError(m)): Promise<void> {
  const { from, to } = typeof range === "string" ? { from: range, to: range } : range;
  const closed = await closedMonthsIn(dbx, organizationId, establishmentId, from, to);
  if (!closed.length) return;
  const names = closed.slice(0, 3).map(monthLabel).join(", ") + (closed.length > 3 ? "…" : "");
  throw toError(`${names} ${closed.length > 1 ? "sont clôturés" : "est clôturé"} pour cet établissement : rouvrez le mois dans Finance › Clôtures (avec un motif) avant de modifier une écriture qui le concerne.`);
}

