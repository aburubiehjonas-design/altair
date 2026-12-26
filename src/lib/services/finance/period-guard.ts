/**
 * Garde des mois clos (FIN-004), sans dépendance vers le calcul du résultat : importable depuis tout service d'écriture.
 */
import { allFor } from "@/lib/db/concurrency";
import { and, asc, desc, eq, gte, lt, lte } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { DomainError, type DomainErrorOptions } from "@/lib/errors";
import { employeeTransfers, homesBetween } from "@/lib/services/team/employee-homes";

/** Écriture refusée dans un mois clôturé (Finance › Clôtures) : code « mois_clos ». */
export class PeriodClosedError extends DomainError {
  override name = "PeriodClosedError";
  constructor(message?: string, options?: Omit<DomainErrorOptions, "code">) {
    super(message, { ...options, code: "mois_clos" });
  }
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function monthBounds(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}
export const monthLabel = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const s = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("fr-FR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/** Mois clos d'un établissement qui touchent la plage (jours inclus, AAAA-MM-JJ). Interne : l'appelant a vérifié les droits. */
export async function closedMonthsIn(
  dbx: Pick<DB, "select">,
  organizationId: string,
  establishmentId: string,
  from: string,
  to: string,
): Promise<string[]> {
  // Date illisible : refus (jamais « aucun mois clos » par défaut).
  if (!DAY.test(from) || !DAY.test(to))
    throw new PeriodClosedError("Date illisible : impossible de vérifier que le mois n'est pas clôturé.");
  const [a, b] = from <= to ? [from, to] : [to, from];
  const C = schema.periodCloses;
  const rows = await dbx
    .select({ month: C.month })
    .from(C)
    .where(
      and(
        eq(C.organizationId, organizationId),
        eq(C.establishmentId, establishmentId),
        gte(C.month, a.slice(0, 7)),
        lte(C.month, b.slice(0, 7)),
      ),
    )
    .orderBy(C.month);
  return rows.map((r) => r.month);
}

/**
 * Refuse une écriture datée dans un mois clos. `range` : un jour, ou une plage (un contrat qui court sans fin passe
 * « 9999-12-31 »). `toError` permet de lever l'erreur du module appelant, pour que son écran affiche le message.
 */
export async function assertPeriodOpen(
  dbx: Pick<DB, "select">,
  organizationId: string,
  establishmentId: string,
  range: string | { from: string; to: string },
  toError: (message: string) => Error = (m) => new PeriodClosedError(m),
): Promise<void> {
  const { from, to } = typeof range === "string" ? { from: range, to: range } : range;
  const closed = await closedMonthsIn(dbx, organizationId, establishmentId, from, to);
  if (!closed.length) return;
  const names = closed.slice(0, 3).map(monthLabel).join(", ") + (closed.length > 3 ? "…" : "");
  throw toError(
    `${names} ${closed.length > 1 ? "sont clôturés" : "est clôturé"} pour cet établissement : déverrouillez le mois (RH › Fin de mois ou Finance › Clôtures, avec un motif) avant de modifier une écriture qui le concerne.`,
  );
}

/**
 * Plage de jours dont le coût des marchandises dépend d'une écriture de stock datée `date` (facture, avoir, réception,
 * inventaire, transfert) : avec la consommation entre inventaires, l'intervalle encadré par l'inventaire validé précédent
 * et le suivant est recalculé en entier. Sans inventaire suivant, seuls les jours à partir de `date` bougent.
 * `inventory` : l'écriture est elle-même un inventaire (il découpe l'intervalle qui le contient).
 */
export async function stockIntervalOf(
  dbx: DB,
  organizationId: string,
  establishmentId: string,
  date: string,
  opts: { inventory?: boolean } = {},
): Promise<{ from: string; to: string }> {
  if (!DAY.test(date))
    throw new PeriodClosedError("Date illisible : impossible de vérifier que le mois n'est pas clôturé.");
  const I = schema.inventories;
  const base = and(
    eq(I.organizationId, organizationId),
    eq(I.establishmentId, establishmentId),
    eq(I.status, "validated"),
  );
  const [[prev], [next]] = await allFor(dbx, [
    () =>
      dbx
        .select({ d: I.countDate })
        .from(I)
        .where(and(base, lt(I.countDate, date)))
        .orderBy(desc(I.countDate))
        .limit(1),
    () =>
      dbx
        .select({ d: I.countDate })
        .from(I)
        .where(and(base, gte(I.countDate, date)))
        .orderBy(asc(I.countDate))
        .limit(1),
  ]);
  const dayAfter = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  // Sans inventaire suivant, aucune chaîne ne couvre la date : seule elle bouge (les achats comptent au jour de leur date).
  // Un inventaire, lui, crée la chaîne avec le précédent : tout l'intervalle depuis le précédent est recalculé.
  if (!next && !opts.inventory) return { from: date, to: date };
  let from = prev ? dayAfter(prev.d) : date;
  // Un mois sans inventaire à son premier jour (ou avant) est chiffré sur ses achats, pas par la chaîne : l'intervalle ne
  // remonte pas dans ce mois (premier inventaire le 15/11 : novembre reste chiffré sur ses achats).
  if (prev) {
    const monthStart = `${from.slice(0, 7)}-01`;
    const [opening] = await dbx
      .select({ d: I.countDate })
      .from(I)
      .where(and(base, lte(I.countDate, monthStart)))
      .limit(1);
    if (!opening) {
      const [y, m] = from.split("-").map(Number) as [number, number];
      const nextMonth = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
      from = nextMonth < date ? nextMonth : date;
    }
  }
  return { from, to: next ? next.d : date };
}

/** Garde d'une écriture de stock : refusée si l'intervalle d'inventaires qu'elle modifie touche un mois clos. */
export async function assertStockPeriodOpen(
  dbx: DB,
  organizationId: string,
  establishmentId: string,
  date: string,
  toError: (message: string) => Error = (m) => new PeriodClosedError(m),
  opts: { inventory?: boolean; cogs?: boolean } = {},
) {
  // Écriture hors coût des marchandises (charges, investissements…) : seul son jour compte.
  if (opts.cogs === false) return assertPeriodOpen(dbx, organizationId, establishmentId, date, toError);
  const r = await stockIntervalOf(dbx, organizationId, establishmentId, date, { inventory: opts.inventory });
  await assertPeriodOpen(
    dbx,
    organizationId,
    establishmentId,
    { from: r.from < date ? r.from : date, to: r.to > date ? r.to : date },
    (m) =>
      toError(
        `${m} (Le coût des marchandises est calculé entre deux inventaires : cette écriture modifie toute la période qu'ils encadrent.)`,
      ),
  );
}

/**
 * Garde des heures d'un salarié sur une plage : tous les établissements où il a des shifts ou des pointages dans la plage
 * (la paie suit l'établissement du shift), plus son établissement de rattachement. `homes` : le rattachement actuel ; après une
 * mutation, chaque restaurant n'est contrôlé que pour la période où il était le sien (CA02-13).
 */
export async function assertEmployeePeriodOpen(
  dbx: DB,
  organizationId: string,
  employeeId: string,
  range: { from: string; to: string },
  homes: string[],
  toError: (message: string) => Error = (m) => new PeriodClosedError(m),
) {
  const S = schema.shifts,
    C = schema.clockEvents;
  const [a, b, transfers] = await allFor(dbx, [
    () =>
      dbx
        .selectDistinct({ e: S.establishmentId })
        .from(S)
        .where(
          and(
            eq(S.organizationId, organizationId),
            eq(S.employeeId, employeeId),
            gte(S.date, range.from),
            lte(S.date, range.to),
          ),
        ),
    () =>
      dbx
        .selectDistinct({ e: C.establishmentId })
        .from(C)
        .where(
          and(
            eq(C.organizationId, organizationId),
            eq(C.employeeId, employeeId),
            gte(C.day, range.from),
            lte(C.day, range.to),
          ),
        ),
    () => employeeTransfers(organizationId, dbx, employeeId),
  ]);
  for (const e of new Set([...a.map((x) => x.e), ...b.map((x) => x.e)]))
    await assertPeriodOpen(dbx, organizationId, e, range, toError);
  for (const home of homes)
    for (const h of homesBetween(transfers, { id: employeeId, establishmentId: home }, range))
      await assertPeriodOpen(dbx, organizationId, h.establishmentId, { from: h.from, to: h.to }, toError);
}
