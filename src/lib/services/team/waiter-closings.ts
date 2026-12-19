/**
 * Clôture de caisse par serveur (v0.150, demande du porteur) : chaque soir, la liste des serveurs avec leur caisse
 * par catégorie (groupe, CB, espèces, autres) et le total, puis le récapitulatif « Total clôture caisse » qui additionne tout le monde.
 * - Automatique : les montants viennent des ventes importées de la caisse officielle (serveur du ticket × mode de paiement).
 *   Quand Cashpad sera relié, ses ventes arrivent par le même chemin : plus rien à noter. Cashpad n'est jamais appelé ni modifié ici.
 * - En secours : saisie à la main par serveur (une ressaisie annule la précédente, jamais de modification ni de suppression).
 * - Pas de fond de caisse. Montants en décimal exact (Money). Un serveur sans montant affiche « Donnée manquante », jamais 0.
 * - Les montants issus des ventes exigent « sales.view » et « team.view » (détail par serveur, comme dans le reporting).
 */
import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { Money, normalizeLabelKey } from "@/lib/finance";
import { HaccpError as CashError } from "@/lib/haccp/errors";
import { TILL_BUCKETS, parseEuro, tillRecap, tillTotal, tillsByWaiter, type TillAmounts } from "@/lib/ops/service";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { dayRoster } from "@/lib/services/reservations/service-day";

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
export const NO_WAITER = "Sans serveur";
const SERVICE_TEAMS = /salle|service|bar|serveu|runner|accueil/i;

export const waiterClosingSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  waiter: z.string().trim().min(1, "Nom du serveur obligatoire").max(120),
  groupe: z.string().optional().default(""),
  cb: z.string().optional().default(""),
  especes: z.string().optional().default(""),
  autre: z.string().optional().default(""),
});

/** Saisie de secours de la caisse d'un serveur pour la journée en cours (jamais antidatée). Remplace une saisie précédente du même serveur. */
export async function recordWaiterClosing(
  ctx: AccessContext,
  input: z.input<typeof waiterClosingSchema>,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "cash.count");
  const d = waiterClosingSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  const amounts: Record<string, string> = {};
  let any = false;
  for (const b of TILL_BUCKETS) {
    let v: string | null;
    try {
      v = parseEuro(d[b.code], b.label);
    } catch (e) {
      throw new CashError((e as Error).message);
    }
    if (v !== null && Money.of(v).compare(Money.zero()) < 0)
      throw new CashError(`${b.label} : montant positif attendu.`);
    if (v !== null) any = true;
    amounts[b.code] = v ?? "0";
  }
  if (!any) throw new CashError("Indiquez au moins un montant (groupe, CB, espèces ou autres).");
  const key = normalizeLabelKey(d.waiter);
  if (!key) throw new CashError("Nom du serveur obligatoire.");
  const day = parisDay(now);
  const w = schema.waiterClosings;
  return dbx.transaction(async (tx) => {
    const previous = await tx
      .select({ id: w.id })
      .from(w)
      .where(
        and(
          eq(w.organizationId, ctx.organizationId),
          eq(w.establishmentId, d.establishmentId),
          eq(w.businessDay, day),
          eq(w.waiterKey, key),
          isNull(w.cancelledAt),
        ),
      );
    for (const p of previous) {
      await tx
        .update(w)
        .set({ cancelledAt: now, cancelledBy: ctx.userId, cancelReason: "Remplacée par une nouvelle saisie" })
        .where(eq(w.id, p.id));
    }
    const [row] = await tx
      .insert(w)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: d.establishmentId,
        businessDay: day,
        waiterLabel: d.waiter,
        waiterKey: key,
        groupe: amounts.groupe!,
        cb: amounts.cb!,
        especes: amounts.especes!,
        autre: amounts.autre!,
        recordedBy: ctx.userId,
        recordedAt: now,
      })
      .returning({ id: w.id });
    const total = Money.sum(TILL_BUCKETS.map((b) => Money.of(amounts[b.code]!)))
      .round()
      .toFixed();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "waiter_closing.record",
      entityType: "waiter_closing",
      entityId: row!.id,
      after: { day, waiter: d.waiter, ...amounts, total, replaced: previous.map((p) => p.id) },
    });
    return { id: row!.id, total };
  });
}

export async function cancelWaiterClosing(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "finance.view");
  assertPermission(ctx, "cash.count");
  const why = reason.trim();
  if (why.length < 3) throw new CashError("Indiquez le motif de l'annulation.");
  if (!isUuid(id)) throw new CashError("Saisie introuvable.", { code: "introuvable" });
  const w = schema.waiterClosings;
  const [r] = await dbx
    .select({
      id: w.id,
      establishmentId: w.establishmentId,
      cancelledAt: w.cancelledAt,
      waiterLabel: w.waiterLabel,
      businessDay: w.businessDay,
    })
    .from(w)
    .where(and(eq(w.id, id), eq(w.organizationId, ctx.organizationId)));
  if (!r) throw new CashError("Saisie introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (r.cancelledAt) throw new CashError("Cette saisie est déjà annulée.");
  await dbx.transaction(async (tx) => {
    await tx
      .update(w)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 300) })
      .where(eq(w.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "waiter_closing.cancel",
      entityType: "waiter_closing",
      entityId: id,
      before: r,
      after: { cancelReason: why },
    });
  });
}

/**
 * Caisses des serveurs d'après les ventes importées d'une journée : chaque paiement est rangé sous le serveur de son ticket.
 * Tickets avec lignes de paiement (format v2) : ces lignes font foi. Sinon : mode de paiement de chaque ligne de vente.
 * null quand aucune vente n'est importée ce jour (« Donnée manquante »).
 */
export async function salesTillsOn(ctx: AccessContext, establishmentId: string, day: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "sales.view");
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const s = schema.salesEntries,
    p = schema.salesPayments;
  const scope = (t: typeof s | typeof p) =>
    and(eq(t.organizationId, ctx.organizationId), eq(t.establishmentId, establishmentId), eq(t.businessDate, day));
  const [lines, payments] = await Promise.all([
    dbx
      .select({ ticketRef: s.ticketRef, serverName: s.serverName, method: s.paymentMethod, amount: s.amountTtc })
      .from(s)
      .where(scope(s)),
    dbx.select({ ticketRef: p.ticketRef, method: p.method, amount: p.amountTtc }).from(p).where(scope(p)),
  ]);
  if (!lines.length && !payments.length) return null;
  const serverOf = new Map<string, string>();
  for (const l of lines)
    if (l.serverName?.trim() && !serverOf.has(l.ticketRef)) serverOf.set(l.ticketRef, l.serverName.trim());
  const paidTickets = new Set(payments.map((x) => x.ticketRef));
  const flows: { waiter: string; method: string | null; amount: Money }[] = [];
  let unknownMethod = false;
  for (const x of payments)
    flows.push({ waiter: serverOf.get(x.ticketRef) ?? NO_WAITER, method: x.method, amount: Money.of(x.amount) });
  for (const l of lines) {
    if (paidTickets.has(l.ticketRef)) continue;
    if (!l.method?.trim()) unknownMethod = true;
    flows.push({ waiter: serverOf.get(l.ticketRef) ?? NO_WAITER, method: l.method, amount: Money.of(l.amount) });
  }
  // Regroupe les libellés qui ne diffèrent que par la casse ou les accents (« Léa », « LEA »).
  const labels = new Map<string, string>();
  for (const f of flows) {
    const k = normalizeLabelKey(f.waiter);
    if (!labels.has(k)) labels.set(k, f.waiter);
    f.waiter = labels.get(k)!;
  }
  const warnings: string[] = [];
  if (unknownMethod)
    warnings.push("Des ventes importées n'ont pas de mode de paiement : leur montant est rangé dans « Autres ».");
  if (flows.some((f) => f.waiter === NO_WAITER))
    warnings.push(
      "Des tickets n'ont pas de serveur dans le fichier de caisse : ils sont regroupés sous « Sans serveur ».",
    );
  return { tills: tillsByWaiter(flows), warnings };
}

export type WaiterTillRow = {
  key: string;
  label: string;
  /** Montants retenus : saisie de secours si elle existe, sinon caisse (ventes importées). null = « Donnée manquante ». */
  amounts: TillAmounts | null;
  total: Money | null;
  source: "caisse" | "saisie" | null;
  /** Montants lus dans les ventes importées (null si non disponibles ou non autorisés). */
  fromSales: TillAmounts | null;
  /** Écart saisie − caisse sur le total, quand les deux existent. */
  gap: Money | null;
  manual: { id: string; recordedAt: Date; by: string } | null;
  onDuty: boolean;
};

/**
 * Clôture de la journée : un serveur par ligne (ventes importées ∪ saisies ∪ équipe de salle au planning) et le récapitulatif.
 * Le récapitulatif n'additionne que les serveurs dont la caisse est connue ; `missing` compte les autres.
 */
export async function waiterClosingDay(ctx: AccessContext, establishmentId: string, day: string, dbx: DB = defaultDb) {
  if (!hasPermission(ctx, "finance.view")) assertPermission(ctx, "cash.count");
  await requireEstablishment(ctx, establishmentId, dbx);
  const canSales = hasPermission(ctx, "sales.view") && hasPermission(ctx, "team.view");
  const w = schema.waiterClosings;
  const [sales, manualRows, roster] = await Promise.all([
    canSales ? salesTillsOn(ctx, establishmentId, day, dbx) : Promise.resolve(null),
    dbx
      .select({
        id: w.id,
        label: w.waiterLabel,
        key: w.waiterKey,
        groupe: w.groupe,
        cb: w.cb,
        especes: w.especes,
        autre: w.autre,
        recordedAt: w.recordedAt,
        by: schema.users.displayName,
      })
      .from(w)
      .innerJoin(schema.users, eq(schema.users.id, w.recordedBy))
      .where(
        and(
          eq(w.organizationId, ctx.organizationId),
          eq(w.establishmentId, establishmentId),
          eq(w.businessDay, day),
          isNull(w.cancelledAt),
        ),
      )
      .orderBy(asc(w.recordedAt)),
    dayRoster(ctx, establishmentId, day, dbx),
  ]);
  const rows = new Map<string, WaiterTillRow>();
  const row = (label: string) => {
    const key = normalizeLabelKey(label);
    let r = rows.get(key);
    if (!r) {
      r = {
        key,
        label,
        amounts: null,
        total: null,
        source: null,
        fromSales: null,
        gap: null,
        manual: null,
        onDuty: false,
      };
      rows.set(key, r);
    }
    return r;
  };
  for (const [label, t] of sales?.tills ?? []) row(label).fromSales = t;
  for (const m of manualRows) {
    const r = row(m.label);
    r.manual = { id: m.id, recordedAt: m.recordedAt, by: m.by };
    r.amounts = {
      groupe: Money.of(m.groupe),
      cb: Money.of(m.cb),
      especes: Money.of(m.especes),
      autre: Money.of(m.autre),
    };
    r.source = "saisie";
  }
  // Équipe de salle au planning : apparaît même sans vente ni saisie, pour ne pas oublier une caisse.
  const servers = new Set(rows.keys());
  for (const p of roster.filter((x) => x.team && SERVICE_TEAMS.test(x.team))) {
    const first = normalizeLabelKey(p.name.split(" ")[0] ?? "");
    const already = [...servers].some(
      (k) => k === normalizeLabelKey(p.name) || k === first || k.split(" ")[0] === first,
    );
    if (!already) row(p.name).onDuty = true;
  }
  for (const r of rows.values()) {
    if (!r.amounts && r.fromSales) {
      r.amounts = r.fromSales;
      r.source = "caisse";
    }
    r.total = r.amounts ? tillTotal(r.amounts) : null;
    if (r.source === "saisie" && r.fromSales) r.gap = r.total!.sub(tillTotal(r.fromSales));
  }
  const list = [...rows.values()].sort((a, b) =>
    a.label === NO_WAITER ? 1 : b.label === NO_WAITER ? -1 : a.label.localeCompare(b.label, "fr"),
  );
  const known = list.filter((r) => r.amounts);
  const recap = known.length ? tillRecap(known.map((r) => r.amounts!)) : null;
  return {
    day,
    rows: list,
    recap,
    missing: list.length - known.length,
    canSales,
    salesImported: sales !== null,
    warnings: [
      ...(canSales && !sales
        ? [
            "Aucune vente importée ce jour : les caisses se rempliront toutes seules dès que la caisse sera reliée ou le fichier importé. En attendant, saisissez-les à la main.",
          ]
        : []),
      ...(sales?.warnings ?? []),
    ],
  };
}

/** Pour le rapport de fermeture : total clôture caisse (null = « Donnée manquante »). */
export async function closingTillTotal(ctx: AccessContext, establishmentId: string, day: string, dbx: DB = defaultDb) {
  const d = await waiterClosingDay(ctx, establishmentId, day, dbx);
  return { total: d.recap?.total ?? null, waiters: d.rows.filter((r) => r.amounts).length, missing: d.missing };
}
