/**
 * Clôture mensuelle des périodes (FIN-004) : le passé ne change plus en silence.
 * - Clôturer un mois terminé fige ses chiffres principaux (instantané) ; droit « budget.manage », journalisé.
 * - Une écriture datée dans un mois clos (facture, avoir, charge, shift, absence, contrat, inventaire, import de ventes) est
 *   refusée : il faut rouvrir le mois, avec un motif obligatoire (journalisé avec l'instantané d'avant).
 * - À la nouvelle clôture, l'écart avec l'instantané précédent est chiffré et journalisé (« septembre : résultat −4 000,00 € »).
 * - Les données des logiciels officiels (Pennylane, caisse) arrivent sans être bloquées : l'écart entre l'instantané et le
 *   calcul du jour est toujours montré sur l'écran des clôtures, jamais masqué.
 */
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { D, addDays } from "@/lib/finance";
import { allFor } from "@/lib/db/concurrency";
import { holesOf, lateSalesNotice, missingSales, salesHolesNotice, salesRhythm } from "@/lib/home/late-sales";
import { dailyActuals, enteredClosures } from "@/lib/services/finance/forecast";
import { requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { loadOperatingInputs } from "@/lib/services/steering/reporting-entrees";
import { monthsShortOfPurchases } from "@/lib/services/finance/purchases-short";
import { monthBounds, monthLabel } from "@/lib/services/finance/period-guard";
import { DomainError } from "@/lib/errors";
import { groupBy } from "@/lib/cache/memo";

export { PeriodClosedError, monthLabel } from "@/lib/services/finance/period-guard";

export class PeriodCloseError extends DomainError {}

const MONTH = /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Clés figées à la clôture (valeurs des Figure du résultat estimé du mois). */
export const SNAPSHOT_KEYS = [
  "revenueHt",
  "costOfGoods",
  "grossMargin",
  "payrollLoaded",
  "chargesHt",
  "operatingResult",
] as const;
export type SnapshotKey = (typeof SNAPSHOT_KEYS)[number];
export const SNAPSHOT_LABELS: Record<SnapshotKey, string> = {
  revenueHt: "Chiffre d'affaires HT",
  costOfGoods: "Coût des marchandises",
  grossMargin: "Marge brute",
  payrollLoaded: "Masse salariale chargée",
  chargesHt: "Charges HT",
  operatingResult: "Résultat estimé",
};

async function snapshotOf(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  dbx: DB,
): Promise<Record<SnapshotKey, string | null>> {
  const r = await getOperatingResult(ctx, [establishmentId], monthBounds(month), dbx);
  return Object.fromEntries(SNAPSHOT_KEYS.map((k) => [k, r[k].value])) as Record<SnapshotKey, string | null>;
}

/** Écart clé par clé (après − avant) ; null si l'une des deux valeurs manque. */
export function snapshotDelta(
  before: Record<string, string | null | undefined>,
  after: Record<string, string | null | undefined>,
): Record<SnapshotKey, string | null> {
  return Object.fromEntries(
    SNAPSHOT_KEYS.map((k) => {
      const a = before[k],
        b = after[k];
      return [k, a != null && b != null ? new D(b).minus(new D(a)).toFixed(2) : null];
    }),
  ) as Record<SnapshotKey, string | null>;
}

/** Clôture un mois terminé : instantané des chiffres, écart chiffré avec la clôture précédente s'il a été rouvert. */
export async function closePeriod(
  ctx: AccessContext,
  input: { establishmentId: string; month: string; note?: string | null; today: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "budget.manage");
  assertPermission(ctx, "finance.view");
  if (!UUID.test(input.establishmentId))
    throw new PeriodCloseError("Établissement introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, input.establishmentId, dbx);
  if (!MONTH.test(input.month)) throw new PeriodCloseError("Mois invalide.");
  if (monthBounds(input.month).to >= input.today) throw new PeriodCloseError("Seul un mois terminé peut être clôturé.");
  const C = schema.periodCloses;
  const [already] = await dbx
    .select({ id: C.id })
    .from(C)
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        eq(C.establishmentId, input.establishmentId),
        eq(C.month, input.month),
      ),
    );
  if (already) throw new PeriodCloseError(`${monthLabel(input.month)} est déjà clôturé.`);
  const snapshot = await snapshotOf(ctx, input.establishmentId, input.month, dbx);
  // Dernière réouverture de ce mois : l'instantané d'alors sert à chiffrer ce que la réouverture a changé. Un verrou posé puis
  // levé depuis RH › Fin de mois n'a figé aucun chiffre : pris pour référence, il effaçait l'écart (C19-330).
  const A = schema.auditLog;
  const [reopen] = await dbx
    .select({ before: A.before })
    .from(A)
    .where(
      and(
        eq(A.organizationId, ctx.organizationId),
        eq(A.action, "period.reopen"),
        eq(A.entityType, "period_close"),
        eq(A.entityId, `${input.establishmentId}:${input.month}`),
        sql`${A.before}->'snapshot'->>'source' is null`,
      ),
    )
    .orderBy(desc(A.chainSeq))
    .limit(1);
  const previous = (reopen?.before as { snapshot?: Record<string, string | null> } | null)?.snapshot ?? null;
  const changeSincePrevious = previous ? snapshotDelta(previous, snapshot) : null;
  const note = input.note?.trim().slice(0, 500) || null;
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(C)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: input.establishmentId,
        month: input.month,
        snapshot,
        note,
        closedBy: ctx.userId,
      })
      .onConflictDoNothing()
      .returning();
    if (!row) throw new PeriodCloseError(`${monthLabel(input.month)} est déjà clôturé.`);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "period.close",
      entityType: "period_close",
      entityId: `${input.establishmentId}:${input.month}`,
      establishmentId: input.establishmentId,
      before: null,
      after: { month: input.month, snapshot, note, changeSincePrevious },
    });
    return { ...row, changeSincePrevious };
  });
}

/** Rouvre un mois clos : motif obligatoire, instantané gardé au journal (pour chiffrer l'écart à la prochaine clôture). */
export async function reopenPeriod(
  ctx: AccessContext,
  input: { establishmentId: string; month: string; reason: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "budget.manage");
  if (!UUID.test(input.establishmentId))
    throw new PeriodCloseError("Établissement introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, input.establishmentId, dbx);
  const reason = input.reason?.trim() ?? "";
  if (reason.length < 5) throw new PeriodCloseError("Indiquez le motif de la réouverture (5 caractères au moins).");
  const C = schema.periodCloses;
  const [row] = await dbx
    .select()
    .from(C)
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        eq(C.establishmentId, input.establishmentId),
        eq(C.month, input.month),
      ),
    );
  if (!row) throw new PeriodCloseError("Ce mois n'est pas clôturé.");
  await dbx.transaction(async (tx) => {
    // Deux réouvertures au même instant : une seule est inscrite au journal (C19-331).
    const gone = await tx.delete(C).where(eq(C.id, row.id)).returning({ id: C.id });
    if (!gone.length) throw new PeriodCloseError("Ce mois n'est pas clôturé.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "period.reopen",
      entityType: "period_close",
      entityId: `${input.establishmentId}:${input.month}`,
      establishmentId: input.establishmentId,
      before: {
        month: row.month,
        snapshot: row.snapshot,
        closedAt: row.closedAt.toISOString(),
        closedBy: row.closedBy,
      },
      after: { reason: reason.slice(0, 500) },
    });
  });
}

export interface PeriodCloseRow {
  establishmentId: string;
  month: string;
  closedAt: Date;
  closedBy: string | null;
  note: string | null;
  snapshot: Record<SnapshotKey, string | null>;
  /** Calcul du jour sur le même mois, et écart avec l'instantané (données arrivées après la clôture). */
  current: Record<SnapshotKey, string | null>;
  drift: Record<SnapshotKey, string | null>;
  changed: boolean;
  /** Mois verrouillé depuis RH › Fin de mois : aucun chiffre Finance n'a été figé. */
  fromHr: boolean;
}

/**
 * Mois des 12 derniers mois : clos (instantané, calcul du jour, écart) et mois terminés encore ouverts. `older` : mois clos plus
 * anciens, sans recalcul. Ils refusent toujours les écritures : invisibles, on ne pouvait plus les rouvrir ici (C19-102).
 */
export async function periodCloseOverview(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  dbx: DB = defaultDb,
): Promise<{
  closed: PeriodCloseRow[];
  /**
   * `salesGap` : ventes du mois pas toutes reçues. Après la clôture, leur import serait refusé (C19-137).
   * `purchasesShort` : factures d'achat sans doute pas toutes arrivées, elles seraient refusées aussi (C19-233).
   */
  open: { establishmentId: string; month: string; salesGap: string | null; purchasesShort: boolean }[];
  older: { establishmentId: string; month: string }[];
}> {
  assertPermission(ctx, "finance.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  if (!establishmentIds.length) return { closed: [], open: [], older: [] };
  const months: string[] = [];
  const [ty, tm] = today.split("-").map(Number) as [number, number];
  for (let i = 1; i <= 12; i++) {
    const d = new Date(Date.UTC(ty, tm - 1 - i, 1));
    months.push(d.toISOString().slice(0, 7));
  }
  const C = schema.periodCloses;
  const rows = await dbx
    .select({ c: C, who: schema.users.displayName })
    .from(C)
    .leftJoin(schema.users, eq(schema.users.id, C.closedBy))
    .where(and(eq(C.organizationId, ctx.organizationId), inArray(C.establishmentId, establishmentIds)))
    .orderBy(desc(C.month));
  const oldest = months.at(-1)!;
  const older = rows
    .filter((r) => r.c.month < oldest)
    .map((r) => ({ establishmentId: r.c.establishmentId, month: r.c.month }));
  const closed: PeriodCloseRow[] = [];
  for (const { c, who } of rows.filter((r) => r.c.month >= oldest)) {
    const current = await snapshotOf(ctx, c.establishmentId, c.month, dbx);
    const snapshot = Object.fromEntries(SNAPSHOT_KEYS.map((k) => [k, c.snapshot[k] ?? null])) as Record<
      SnapshotKey,
      string | null
    >;
    const drift = snapshotDelta(snapshot, current);
    const fromHr = c.snapshot.source === "rh";
    // Verrou posé depuis RH › Fin de mois (v0.630) : pas d'instantané Finance, donc pas d'écart à signaler.
    const changed =
      !fromHr &&
      SNAPSHOT_KEYS.some(
        (k) => (snapshot[k] === null) !== (current[k] === null) || (drift[k] !== null && !new D(drift[k]!).isZero()),
      );
    closed.push({
      establishmentId: c.establishmentId,
      month: c.month,
      closedAt: c.closedAt,
      closedBy: who,
      note: c.note,
      snapshot,
      current,
      drift,
      changed,
      fromHr,
    });
  }
  const isClosed = new Set(rows.map((r) => `${r.c.establishmentId}:${r.c.month}`));
  const period = { from: monthBounds(oldest).from, to: monthBounds(months[0]!).to };
  const [sold, noted] = await allFor(dbx, [
    () => dailyActuals(ctx, establishmentIds, { from: period.from, to: addDays(today, -1) }, dbx),
    () => enteredClosures(ctx, establishmentIds, period, dbx, true),
  ]);
  // Ventes et rythme d'ouverture de chaque restaurant, préparés une fois pour ses douze mois (vitesse, tour 110).
  const salesOf = new Map(
    [...groupBy(sold, (r) => r.establishmentId)].map(([id, mine]) => [
      id,
      { mine, rhythm: salesRhythm(mine.map((r) => r.date)) },
    ]),
  );
  const salesGap = (id: string, month: string) => {
    const known = salesOf.get(id);
    // Mois sans aucune vente de caisse : chiffre du comptable ou « Donnée manquante », déjà dit ailleurs.
    if (!known?.mine.some((r) => r.date.startsWith(month))) return null;
    const b = monthBounds(month);
    const holes = salesHolesNotice(holesOf(id, known.rhythm, b, noted), new Map());
    return (
      [lateSalesNotice(missingSales(known.mine, [id], b, noted), new Map()), holes && `Aucune vente ${holes}`]
        .filter(Boolean)
        .join(" ") || null
    );
  };
  // Un restaurant à la fois : la part d'achats habituelle est la sienne, sur les 12 mois.
  const short = new Set<string>();
  for (const id of establishmentIds) {
    if (months.every((m) => isClosed.has(`${id}:${m}`))) continue;
    const inputs = await loadOperatingInputs(ctx, [id], period, dbx, { sansSalaires: true });
    for (const m of await monthsShortOfPurchases(inputs, [id], months.map(monthBounds))) short.add(`${id}:${m}`);
  }
  const open = establishmentIds.flatMap((e) =>
    months
      .filter((m) => !isClosed.has(`${e}:${m}`))
      .map((m) => ({ establishmentId: e, month: m, salesGap: salesGap(e, m), purchasesShort: short.has(`${e}:${m}`) })),
  );
  return { closed, open, older };
}
