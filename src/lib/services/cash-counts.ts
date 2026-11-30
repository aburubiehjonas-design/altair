/**
 * Comptage de caisse (v0.120) : à la fermeture (ou à l'ouverture), billets et pièces comptés sur la tablette.
 * - Total en décimal exact (Money), jamais de flottant ; fond de caisse repris automatiquement du comptage précédent.
 * - L'écart compare au fond de caisse + espèces encaissées lues dans les ventes de la caisse officielle (fichier importé ;
 *   Cashpad n'est jamais appelé ni modifié). Sans ventes en espèces connues : « Donnée manquante », jamais 0.
 * - Comptage « à l'aveugle » : la personne qui compte sans le droit finance.view ne voit pas l'attendu ni l'écart.
 * - Un comptage ne se modifie pas : il s'annule avec un motif (finance.view) et se refait.
 * - Sorties d'espèces de la journée (fournisseur payé en liquide, dépôt en banque, pourboires…) : notées par l'équipe, déduites de l'attendu.
 */
import { and, desc, eq, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { Money } from "@/lib/finance";
import { HaccpError as CashError } from "@/lib/haccp/errors";
import { CASH_DENOMINATIONS, CASH_WITHDRAWAL_KINDS, cashGap, cashTotal, isCashMethod, parseEuro, type CashWithdrawalKind } from "@/lib/ops/service";
import { writeAudit } from "./audit";
import { requireEstablishment } from "./scope";
import { getSalesMetrics } from "./reporting";
import { proofPhoto } from "./photo-proof";

export { CashError };
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
const minusDay = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

export const cashCountSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  kind: z.enum(["fermeture", "ouverture"]).default("fermeture"),
  counts: z.record(z.string(), z.coerce.number().int("Nombre entier attendu").min(0, "Nombre positif attendu")),
  openingFloat: z.string().optional().nullable(),
  floatKept: z.string().optional().nullable(),
  comment: z.string().trim().max(1000).optional().nullable().transform((v) => v || null),
});

/** Fond de caisse laissé au dernier comptage de fermeture avant ce jour (reprise automatique), ou null. */
export async function previousFloat(ctx: AccessContext, establishmentId: string, day: string, dbx: DB = defaultDb): Promise<string | null> {
  assertPermission(ctx, "cash.count");
  await requireEstablishment(ctx, establishmentId, dbx);
  const c = schema.cashCounts;
  const [r] = await dbx.select({ floatKept: c.floatKept }).from(c)
    .where(and(eq(c.organizationId, ctx.organizationId), eq(c.establishmentId, establishmentId), eq(c.kind, "fermeture"), isNull(c.cancelledAt), lt(c.businessDay, day), sql`${c.floatKept} IS NOT NULL`))
    .orderBy(desc(c.businessDay), desc(c.countedAt)).limit(1);
  return r?.floatKept ?? null;
}

/** Enregistre un comptage pour la journée de service en cours (jamais antidaté). */
export async function recordCashCount(ctx: AccessContext, input: z.input<typeof cashCountSchema>, photo: Uint8Array | null = null, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "cash.count");
  const d = cashCountSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  const known = new Set<string>(CASH_DENOMINATIONS.map((x) => x.code));
  const unknown = Object.keys(d.counts).find((k) => !known.has(k));
  if (unknown) throw new CashError(`Valeur inconnue : ${unknown} €.`);
  const counts: Record<string, number> = {};
  for (const den of CASH_DENOMINATIONS) { const n = d.counts[den.code]; if (n) counts[den.code] = n; }
  let total: Money, openingFloat: string | null, floatKept: string | null;
  try {
    total = cashTotal(counts);
    openingFloat = parseEuro(d.openingFloat, "Fond de caisse du début");
    floatKept = parseEuro(d.floatKept, "Fond de caisse laissé");
  } catch (e) { throw new CashError((e as Error).message); }
  if (floatKept !== null && Money.of(floatKept).compare(total) > 0) throw new CashError("Le fond de caisse laissé dépasse le total compté.");
  const day = parisDay(now);
  if (openingFloat === null) openingFloat = await previousFloat(ctx, d.establishmentId, day, dbx);
  const p = proofPhoto(photo, "La photo du ticket");
  return dbx.transaction(async (tx) => {
    const [row] = await tx.insert(schema.cashCounts).values({
      organizationId: ctx.organizationId, establishmentId: d.establishmentId, businessDay: day, kind: d.kind, denominations: counts,
      countedTotal: total.round().toFixed(), openingFloat, floatKept, comment: d.comment, photo: p?.data ?? null, photoMime: p?.mime ?? null, countedBy: ctx.userId, countedAt: now,
    }).returning({ id: schema.cashCounts.id, businessDay: schema.cashCounts.businessDay, countedTotal: schema.cashCounts.countedTotal });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "cash_count.record", entityType: "cash_count", entityId: row!.id,
      after: { day, kind: d.kind, counts, countedTotal: row!.countedTotal, openingFloat, floatKept, photo: !!p } });
    return row!;
  });
}

export async function cancelCashCount(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "finance.view");
  assertPermission(ctx, "cash.count");
  const why = reason.trim();
  if (why.length < 3) throw new CashError("Indiquez le motif de l'annulation.");
  if (!isUuid(id)) throw new CashError("Comptage introuvable.");
  const c = schema.cashCounts;
  const [r] = await dbx.select({ id: c.id, establishmentId: c.establishmentId, cancelledAt: c.cancelledAt, countedTotal: c.countedTotal, businessDay: c.businessDay }).from(c).where(and(eq(c.id, id), eq(c.organizationId, ctx.organizationId)));
  if (!r) throw new CashError("Comptage introuvable.");
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (r.cancelledAt) throw new CashError("Ce comptage est déjà annulé.");
  await dbx.transaction(async (tx) => {
    await tx.update(c).set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 300) }).where(eq(c.id, id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "cash_count.cancel", entityType: "cash_count", entityId: id, before: r, after: { cancelReason: why } });
  });
}

export const cashWithdrawalSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  kind: z.enum(CASH_WITHDRAWAL_KINDS.map((k) => k.code) as [CashWithdrawalKind, ...CashWithdrawalKind[]], { message: "Type de sortie invalide" }),
  amount: z.string().min(1, "Montant obligatoire"),
  label: z.string().trim().min(2, "Indiquez pour quoi (fournisseur, banque…)").max(200),
});

/** Note une sortie d'espèces pour la journée de service en cours (jamais antidatée). */
export async function recordCashWithdrawal(ctx: AccessContext, input: z.input<typeof cashWithdrawalSchema>, photo: Uint8Array | null = null, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "cash.count");
  const d = cashWithdrawalSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  let amount: string | null;
  try { amount = parseEuro(d.amount, "Montant"); } catch (e) { throw new CashError((e as Error).message); }
  if (amount === null || Money.of(amount).compare(Money.zero()) <= 0) throw new CashError("Le montant de la sortie doit être supérieur à 0.");
  const p = proofPhoto(photo, "La photo du reçu");
  const day = parisDay(now);
  return dbx.transaction(async (tx) => {
    const [row] = await tx.insert(schema.cashWithdrawals).values({ organizationId: ctx.organizationId, establishmentId: d.establishmentId, businessDay: day, kind: d.kind, amount, label: d.label,
      photo: p?.data ?? null, photoMime: p?.mime ?? null, recordedBy: ctx.userId, recordedAt: now }).returning({ id: schema.cashWithdrawals.id, amount: schema.cashWithdrawals.amount });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "cash_withdrawal.record", entityType: "cash_withdrawal", entityId: row!.id, after: { day, kind: d.kind, amount, label: d.label, photo: !!p } });
    return row!;
  });
}

export async function cancelCashWithdrawal(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "finance.view");
  assertPermission(ctx, "cash.count");
  const why = reason.trim();
  if (why.length < 3) throw new CashError("Indiquez le motif de l'annulation.");
  if (!isUuid(id)) throw new CashError("Sortie introuvable.");
  const w = schema.cashWithdrawals;
  const [r] = await dbx.select({ id: w.id, establishmentId: w.establishmentId, cancelledAt: w.cancelledAt, amount: w.amount, label: w.label, businessDay: w.businessDay }).from(w).where(and(eq(w.id, id), eq(w.organizationId, ctx.organizationId)));
  if (!r) throw new CashError("Sortie introuvable.");
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (r.cancelledAt) throw new CashError("Cette sortie est déjà annulée.");
  await dbx.transaction(async (tx) => {
    await tx.update(w).set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 300) }).where(eq(w.id, id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "cash_withdrawal.cancel", entityType: "cash_withdrawal", entityId: id, before: r, after: { cancelReason: why } });
  });
}

/** Sorties d'espèces d'une journée (toute l'équipe qui compte la caisse les voit : elles n'indiquent pas l'attendu). */
export async function withdrawalsOn(ctx: AccessContext, establishmentId: string, day: string, dbx: DB = defaultDb) {
  if (!hasPermission(ctx, "finance.view")) assertPermission(ctx, "cash.count");
  await requireEstablishment(ctx, establishmentId, dbx);
  const w = schema.cashWithdrawals;
  const rows = await dbx.select({ id: w.id, kind: w.kind, amount: w.amount, label: w.label, recordedAt: w.recordedAt, cancelledAt: w.cancelledAt, cancelReason: w.cancelReason,
    hasPhoto: sql<boolean>`${w.photo} IS NOT NULL`, by: schema.users.displayName }).from(w).innerJoin(schema.users, eq(schema.users.id, w.recordedBy))
    .where(and(eq(w.organizationId, ctx.organizationId), eq(w.establishmentId, establishmentId), eq(w.businessDay, day))).orderBy(w.recordedAt);
  const total = Money.sum(rows.filter((r) => !r.cancelledAt).map((r) => Money.of(r.amount)));
  return { rows, total };
}

export async function readWithdrawalPhoto(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "cash.count");
  if (!isUuid(id)) throw new CashError("Photo introuvable.");
  const w = schema.cashWithdrawals;
  const [r] = await dbx.select({ establishmentId: w.establishmentId, photo: w.photo, mime: w.photoMime }).from(w).where(and(eq(w.id, id), eq(w.organizationId, ctx.organizationId)));
  if (!r || !r.photo || !r.mime) throw new CashError("Photo introuvable.");
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return { data: r.photo, mime: r.mime };
}

/**
 * Espèces encaissées un jour donné d'après les ventes importées (modes de paiement « espèces »).
 * null quand aucune vente n'a de mode de paiement : l'attendu est inconnu.
 */
export async function cashSalesOn(ctx: AccessContext, establishmentId: string, day: string, dbx: DB = defaultDb): Promise<{ amount: Money | null; warnings: string[] }> {
  const m = await getSalesMetrics(ctx, [establishmentId], { from: day, to: day }, dbx);
  if (!m.paymentSplit.length) return { amount: null, warnings: ["Aucune vente importée avec mode de paiement ce jour : espèces encaissées inconnues (Cashpad non connecté, importez le fichier de caisse)."] };
  const cash = m.paymentSplit.filter((p) => isCashMethod(p.method) && p.ttc.value !== null);
  const amount = Money.sum(cash.map((p) => Money.of(p.ttc.value!)));
  return { amount, warnings: m.paymentCoverage.warnings.length ? [...m.paymentCoverage.warnings] : [] };
}

const cols = {
  id: schema.cashCounts.id, establishmentId: schema.cashCounts.establishmentId, businessDay: schema.cashCounts.businessDay, kind: schema.cashCounts.kind,
  denominations: schema.cashCounts.denominations, countedTotal: schema.cashCounts.countedTotal, openingFloat: schema.cashCounts.openingFloat, floatKept: schema.cashCounts.floatKept,
  comment: schema.cashCounts.comment, countedAt: schema.cashCounts.countedAt, cancelledAt: schema.cashCounts.cancelledAt, cancelReason: schema.cashCounts.cancelReason,
  hasPhoto: sql<boolean>`${schema.cashCounts.photo} IS NOT NULL`, countedBy: schema.cashCounts.countedBy,
};

/**
 * Comptages d'une journée, avec l'attendu et l'écart pour le dernier comptage de fermeture non annulé.
 * Sans finance.view : seulement ses propres comptages, sans attendu ni écart (comptage à l'aveugle).
 */
export async function cashDay(ctx: AccessContext, establishmentId: string, day: string, dbx: DB = defaultDb) {
  if (!hasPermission(ctx, "finance.view")) assertPermission(ctx, "cash.count");
  await requireEstablishment(ctx, establishmentId, dbx);
  const finance = hasPermission(ctx, "finance.view");
  const c = schema.cashCounts;
  const rows = await dbx.select({ ...cols, by: schema.users.displayName }).from(c).innerJoin(schema.users, eq(schema.users.id, c.countedBy))
    .where(and(eq(c.organizationId, ctx.organizationId), eq(c.establishmentId, establishmentId), eq(c.businessDay, day), finance ? undefined : eq(c.countedBy, ctx.userId)))
    .orderBy(desc(c.countedAt));
  const closing = rows.find((r) => r.kind === "fermeture" && !r.cancelledAt) ?? null;
  const withdrawals = await withdrawalsOn(ctx, establishmentId, day, dbx);
  let expected: Money | null = null, gap: Money | null = null, cashSales: Money | null = null, warnings: string[] = [];
  if (finance && closing && hasPermission(ctx, "sales.view")) {
    const s = await cashSalesOn(ctx, establishmentId, day, dbx);
    cashSales = s.amount; warnings = s.warnings;
    const g = cashGap(Money.of(closing.countedTotal), closing.openingFloat === null ? null : Money.of(closing.openingFloat), cashSales, withdrawals.total);
    expected = g.expected; gap = g.gap;
    if (closing.openingFloat === null) warnings.unshift("Fond de caisse du début inconnu : saisissez-le au prochain comptage (il sera ensuite repris tout seul).");
  }
  return { day, rows, closing, finance, cashSales, withdrawals, expected, gap, warnings };
}

/** Historique des comptages (finance.view) : les N derniers jours. */
export async function listCashCounts(ctx: AccessContext, establishmentId: string, from: string, to: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "finance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const c = schema.cashCounts;
  return dbx.select({ ...cols, by: schema.users.displayName }).from(c).innerJoin(schema.users, eq(schema.users.id, c.countedBy))
    .where(and(eq(c.organizationId, ctx.organizationId), eq(c.establishmentId, establishmentId), sql`${c.businessDay} BETWEEN ${from}::date AND ${to}::date`))
    .orderBy(desc(c.businessDay), desc(c.countedAt)).limit(500);
}

export async function readCashPhoto(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "cash.count");
  if (!isUuid(id)) throw new CashError("Photo introuvable.");
  const c = schema.cashCounts;
  const [r] = await dbx.select({ establishmentId: c.establishmentId, photo: c.photo, mime: c.photoMime, countedBy: c.countedBy }).from(c).where(and(eq(c.id, id), eq(c.organizationId, ctx.organizationId)));
  if (!r || !r.photo || !r.mime) throw new CashError("Photo introuvable.");
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (!hasPermission(ctx, "finance.view") && r.countedBy !== ctx.userId) throw new CashError("Photo introuvable.");
  return { data: r.photo, mime: r.mime };
}

export { minusDay };
