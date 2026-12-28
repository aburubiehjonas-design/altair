/**
 * Commissions des plateformes et redevances de franchise (v0.163, FIN-FEES-001) : règles par établissement
 * (taux, assiette, forfait mensuel) dont le résultat estimé tire chaque jour une charge « estimée ».
 * Les plateformes vues dans les ventes (canal livraison / à emporter, moyen de paiement Uber Eats, Deliveroo…) sont
 * détectées seules et proposées : il ne reste qu'à confirmer le taux du contrat.
 * Droits : voir = finance.view ; régler = expenses.create. Filtrage organization_id, établissement vérifié, audit.
 */
import { ordreNom } from "@/lib/db/contient";
import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { Money, addDays, type Period } from "@/lib/finance";
import { estimateFees, paymentMatches, saleMatchesRule, type FeeRule, type FeeSale } from "@/lib/finance/fee-estimates";
import { writeAudit } from "@/lib/services/core/audit";
import { dejaSaisi, unSeulGeste } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { assertPeriodOpen, closedMonthsIn, monthBounds } from "@/lib/services/finance/period-guard";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { connu } from "@/lib/format/dictionnaire";

export class FeeRuleError extends DomainError {}
const F = schema.establishmentFeeRules;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const SALES_CHANNELS = {
  sur_place: "Sur place",
  emporter: "À emporter",
  livraison: "Livraison",
  click_collect: "Click & collect",
  autre: "Autre",
} as const;

/** Plateformes connues : moyen de paiement à reconnaître et taux courant indicatif (à remplacer par celui du contrat). */
export const KNOWN_PLATFORMS = [
  { key: "uber", label: "Uber Eats", typicalPct: "30" },
  { key: "deliveroo", label: "Deliveroo", typicalPct: "30" },
  { key: "just eat", label: "Just Eat", typicalPct: "14" },
  { key: "thefork", label: "TheFork", typicalPct: "0" },
] as const;

const dec = z
  .string()
  .trim()
  .transform((v) => typedNumber(v, "€%"));
export const feeRuleSchema = z
  .object({
    establishmentId: z.string().uuid("Établissement obligatoire"),
    kind: z.enum(["plateforme", "franchise"], { message: "Type invalide" }),
    label: z.string().trim().min(1, "Nom obligatoire").max(80, "Nom trop long"),
    ratePct: dec.refine((v) => /^\d{1,2}(\.\d{1,2})?$/.test(v), "Taux invalide (de 0 à 99,99 %)"),
    basis: z.enum(["ttc", "ht"]),
    matchChannel: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || connu(SALES_CHANNELS, v), "Canal invalide"),
    matchPayment: z
      .string()
      .trim()
      .max(40)
      .optional()
      .nullable()
      .transform((v) => v || null),
    fixedMonthlyHt: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v ? typedNumber(v) : null))
      .refine((v) => v === null || /^\d{1,9}(\.\d{1,2})?$/.test(v), "Forfait mensuel invalide (ex. 350,00)"),
    validFrom: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Date de début obligatoire")
      .refine(isCalendarDay, "Date de début obligatoire"),
    validTo: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine(
        (v) => v === null || isCalendarDay(v),
        "Date de fin incomplète : choisissez le jour, le mois et l'année.",
      ),
  })
  .refine((r) => !r.validTo || r.validTo >= r.validFrom, {
    message: "La date de fin précède la date de début",
    path: ["validTo"],
  })
  .refine((r) => r.kind === "franchise" || r.matchChannel || r.matchPayment, {
    message:
      "Une plateforme doit cibler un canal ou un moyen de paiement (sinon toutes les ventes seraient commissionnées).",
    path: ["matchPayment"],
  })
  .refine((r) => Number(r.ratePct) > 0 || r.fixedMonthlyHt, {
    message: "Indiquez un taux ou un forfait mensuel",
    path: ["ratePct"],
  });
export type FeeRuleInput = z.input<typeof feeRuleSchema>;

/** Règles actives des établissements. Ne vérifie aucun droit : l'appelant (résultat estimé) l'a fait. */
export async function feeRulesUnchecked(
  ctx: AccessContext,
  establishmentIds: string[],
  dbx: DB = defaultDb,
): Promise<FeeRule[]> {
  if (!establishmentIds.length) return [];
  const rows = await dbx
    .select()
    .from(F)
    .where(
      and(eq(F.organizationId, ctx.organizationId), inArray(F.establishmentId, establishmentIds), isNull(F.archivedAt)),
    );
  return rows.map((r) => ({
    id: r.id,
    establishmentId: r.establishmentId,
    kind: r.kind as FeeRule["kind"],
    label: r.label,
    ratePct: r.ratePct,
    basis: r.basis as FeeRule["basis"],
    matchChannel: r.matchChannel,
    matchPayment: r.matchPayment,
    fixedMonthlyHt: r.fixedMonthlyHt,
    validFrom: r.validFrom,
    validTo: r.validTo,
  }));
}

/**
 * Tickets réglés par des lignes de paiement (fichier de caisse détaillé) : leurs articles ne portent aucun moyen de paiement,
 * et une commission réglée sur « Uber Eats » restait à 0 € (C19-308). Rend, pour les moyens de paiement voulus, la part de
 * chaque ticket qu'ils ont réglée, puis la même part en négatif sans moyen de paiement : ajoutées aux ventes, ces lignes
 * déplacent un montant d'un moyen à l'autre sans changer le total. Ventes et paiements sont lus ensemble, ticket par ticket :
 * une jointure prenait plus d'une minute après un gros import. Ne vérifie aucun droit : l'appelant l'a fait.
 */
export async function platformPaidSales(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  wanted: readonly string[],
  dbx: DB = defaultDb,
): Promise<readonly PlatformSale[]> {
  if (!establishmentIds.length || !wanted.length) return [];
  const org = ctx.organizationId,
    read = () => platformPaidUncached(ctx, establishmentIds, period, wanted, dbx);
  if (dbx !== defaultDb) return read();
  const B = schema.salesImportBatches;
  return PLATFORM_PAID.lire(
    JSON.stringify([org, establishmentIds, period.from, period.to, wanted]),
    () =>
      empreinteDe(dbx, [
        { suivie: "sales_entries", org, scopes: establishmentIds, jours: period },
        // Les lignes de paiement ne se modifient pas : elles arrivent et repartent avec leur import, dont la ligne change alors.
        { table: B, where: and(eq(B.organizationId, org), inArray(B.establishmentId, establishmentIds)) },
      ]),
    read,
  );
}
type PlatformSale = FeeSale & { n: number };
/** Relues seulement quand un import ou une vente a changé (C10-100) : 15 ms à chaque résultat estimé d'une année. */
const PLATFORM_PAID = new LectureGardee<readonly PlatformSale[]>((v) => v.length);

async function platformPaidUncached(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  wanted: readonly string[],
  dbx: DB,
): Promise<PlatformSale[]> {
  const P = schema.salesPayments;
  const inScope = and(
    eq(P.organizationId, ctx.organizationId),
    inArray(P.establishmentId, establishmentIds),
    gte(P.businessDate, period.from),
    lte(P.businessDate, period.to),
  );
  const methods = (await dbx.selectDistinct({ method: P.method }).from(P).where(inScope))
    .map((x) => x.method)
    .filter((m) => wanted.some((w) => paymentMatches(w, m)));
  if (!methods.length) return [];
  const { rows } = await dbx.execute<{
    establishment_id: string;
    business_date: string;
    channel: string | null;
    method: string;
    ht: string;
    ttc: string;
    n: number;
    whole: number;
  }>(sql`
    WITH pieces AS (
      SELECT establishment_id, business_date, ticket_ref, channel, amount_ht AS ht, amount_ttc AS ttc,
        NULL::text AS method, NULL::numeric AS paid
      FROM sales_entries
      WHERE organization_id = ${ctx.organizationId} AND establishment_id IN ${establishmentIds}
        AND business_date BETWEEN ${period.from} AND ${period.to} AND payment_method IS NULL
      UNION ALL
      SELECT establishment_id, business_date, ticket_ref, NULL, NULL, NULL, method, amount_ttc
      FROM sales_payments
      WHERE ${inScope}
    ), tickets AS (
      SELECT establishment_id, business_date, channel, ht, ttc, sum(paid) OVER ticket AS total,
        ARRAY[${sql.join(
          methods.map((m) => sql`sum(paid) FILTER (WHERE method = ${m}) OVER ticket`),
          sql`, `,
        )}] AS amounts
      FROM pieces
      WINDOW ticket AS (PARTITION BY establishment_id, business_date, ticket_ref)
    )
    SELECT t.establishment_id, t.business_date::text, t.channel, p.method,
      sum(CASE WHEN p.amount = t.total THEN t.ht ELSE round(t.ht * p.amount / t.total, 8) END)::text AS ht,
      sum(CASE WHEN p.amount = t.total THEN t.ttc ELSE round(t.ttc * p.amount / t.total, 8) END)::text AS ttc,
      count(*)::int AS n, (count(*) FILTER (WHERE p.amount = t.total))::int AS whole
    FROM tickets t
    CROSS JOIN LATERAL unnest(ARRAY[${sql.join(
      methods.map((m) => sql`${m}`),
      sql`, `,
    )}]::text[], t.amounts) AS p(method, amount)
    WHERE t.ht IS NOT NULL AND t.total <> 0 AND p.amount IS NOT NULL
    GROUP BY t.establishment_id, t.business_date, t.channel, p.method`);
  return rows.flatMap((r) => {
    const sale = { establishmentId: r.establishment_id, businessDate: r.business_date, channel: r.channel };
    const minus = (v: string) => Money.zero().sub(Money.of(v)).amount.toFixed();
    return [
      { ...sale, paymentMethod: r.method, amountHt: r.ht, amountTtc: r.ttc, n: r.n },
      { ...sale, paymentMethod: null, amountHt: minus(r.ht), amountTtc: minus(r.ttc), n: -r.whole },
    ];
  });
}

/** Moyens de paiement visés par des règles : ceux à chercher dans les lignes de paiement. */
export const paymentsOfRules = (rules: readonly FeeRule[]) => [
  ...new Set(rules.flatMap((r) => (r.matchPayment ? [r.matchPayment] : []))),
];

export async function listFeeRules(
  ctx: AccessContext,
  establishmentIds: string[],
  opts: { archived?: boolean } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "finance.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  if (!establishmentIds.length) return [];
  return dbx
    .select({ rule: F, establishmentName: schema.establishments.name })
    .from(F)
    .innerJoin(schema.establishments, eq(schema.establishments.id, F.establishmentId))
    .where(
      and(
        eq(F.organizationId, ctx.organizationId),
        inArray(F.establishmentId, establishmentIds),
        opts.archived ? isNotNull(F.archivedAt) : isNull(F.archivedAt),
      ),
    )
    .orderBy(ordreNom(schema.establishments.name), asc(F.kind), ordreNom(F.label));
}

type RuleRow = typeof F.$inferSelect;
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type RuleValues = Pick<
  RuleRow,
  | "establishmentId"
  | "kind"
  | "label"
  | "ratePct"
  | "basis"
  | "matchChannel"
  | "matchPayment"
  | "fixedMonthlyHt"
  | "validFrom"
  | "validTo"
>;
const FOREVER = "9999-12-31";
const same = (a: string | null, b: string | null) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();
const sameNumber = (a: string | null, b: string | null) =>
  a === null || b === null ? a === b : Money.of(a).compare(Money.of(b)) === 0;

/**
 * Mois clos (FIN-004, C19-140) : une règle change le résultat de tous les jours qu'elle couvre. Refus si l'un d'eux est dans un
 * mois clôturé, avec la marche à suivre.
 */
const assertRuleOpen = (tx: Tx, ctx: AccessContext, establishmentId: string, from: string, to: string, help: string) =>
  assertPeriodOpen(tx, ctx.organizationId, establishmentId, { from, to }, (m) => new FeeRuleError(`${m} ${help}`));

async function assertChangeOpen(tx: Tx, ctx: AccessContext, before: RuleRow, after: RuleValues) {
  const help =
    "Pour un nouveau taux, gardez cette règle avec une date de fin après le mois clôturé, puis ajoutez-en une nouvelle.";
  const [oldEnd, newEnd] = [before.validTo ?? FOREVER, after.validTo ?? FOREVER];
  const onlyDates =
    before.establishmentId === after.establishmentId &&
    before.kind === after.kind &&
    before.label === after.label &&
    before.basis === after.basis &&
    before.matchChannel === after.matchChannel &&
    before.matchPayment === after.matchPayment &&
    sameNumber(before.ratePct, after.ratePct) &&
    sameNumber(before.fixedMonthlyHt, after.fixedMonthlyHt);
  if (!onlyDates) {
    await assertRuleOpen(tx, ctx, before.establishmentId, before.validFrom, oldEnd, help);
    await assertRuleOpen(tx, ctx, after.establishmentId, after.validFrom, newEnd, help);
    return;
  }
  // Seules les dates changent : seuls les jours ajoutés ou retirés comptent.
  if (before.validFrom !== after.validFrom) {
    const [a, b] = [before.validFrom, after.validFrom].sort() as [string, string];
    await assertRuleOpen(tx, ctx, after.establishmentId, a, addDays(b, -1), help);
  }
  if (oldEnd !== newEnd) {
    const [a, b] = [oldEnd, newEnd].sort() as [string, string];
    await assertRuleOpen(tx, ctx, after.establishmentId, addDays(a, 1), b, help);
  }
}

/** La même règle (nom et ventes visées) deux fois sur les mêmes jours compterait la commission en double (C19-141). */
async function assertNoTwin(tx: Tx, ctx: AccessContext, v: RuleValues, exceptId: string | null) {
  const rows = await tx
    .select()
    .from(F)
    .where(
      and(
        eq(F.organizationId, ctx.organizationId),
        eq(F.establishmentId, v.establishmentId),
        eq(F.kind, v.kind),
        isNull(F.archivedAt),
      ),
    );
  const twin = rows.find(
    (r) =>
      r.id !== exceptId &&
      same(r.label, v.label) &&
      same(r.matchPayment, v.matchPayment) &&
      r.matchChannel === v.matchChannel &&
      r.validFrom <= (v.validTo ?? FOREVER) &&
      v.validFrom <= (r.validTo ?? FOREVER),
  );
  if (twin)
    throw new FeeRuleError(
      `La règle « ${twin.label} » existe déjà pour les mêmes ventes sur ces dates : la commission compterait deux fois. Modifiez-la, ou donnez-lui une date de fin avant d'en ajouter une nouvelle.`,
    );
}

export async function saveFeeRule(ctx: AccessContext, id: string | null, input: FeeRuleInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "expenses.create");
  const v = feeRuleSchema.parse(input);
  await requireEstablishment(ctx, v.establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    const subject = `redevance:${v.establishmentId}`;
    if (id) {
      if (!isUuid(id)) throw new FeeRuleError("Règle introuvable.", { code: "introuvable" });
      const [before] = await tx
        .select()
        .from(F)
        .where(and(eq(F.id, id), eq(F.organizationId, ctx.organizationId)));
      if (!before) throw new FeeRuleError("Règle introuvable.", { code: "introuvable" });
      await requireEstablishment(ctx, before.establishmentId, tx);
      await unSeulGeste(tx, subject);
      if (!before.archivedAt) {
        await assertNoTwin(tx, ctx, v, id);
        await assertChangeOpen(tx, ctx, before, v);
      }
      await tx
        .update(F)
        .set({ ...v, updatedAt: new Date() })
        .where(and(eq(F.id, id), eq(F.organizationId, ctx.organizationId)));
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "fee_rule.update",
        entityType: "fee_rule",
        entityId: id,
        before,
        after: v,
      });
      return id;
    }
    const values = { ...v, organizationId: ctx.organizationId, createdBy: ctx.userId };
    // Double appui : la règle déjà enregistrée est rendue telle quelle.
    const already = await dejaSaisi(tx, F, subject, { ...values, archivedAt: null });
    if (already) return already.id;
    await assertNoTwin(tx, ctx, v, null);
    await assertRuleOpen(
      tx,
      ctx,
      v.establishmentId,
      v.validFrom,
      v.validTo ?? FOREVER,
      "Choisissez une date de début après le mois clôturé.",
    );
    const [r] = await tx.insert(F).values(values).returning({ id: F.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "fee_rule.create",
      entityType: "fee_rule",
      entityId: r!.id,
      after: v,
    });
    return r!.id;
  });
}

export async function setFeeRuleArchived(ctx: AccessContext, id: string, archived: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "expenses.create");
  if (!isUuid(id)) throw new FeeRuleError("Règle introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select()
    .from(F)
    .where(and(eq(F.id, id), eq(F.organizationId, ctx.organizationId)));
  if (!r) throw new FeeRuleError("Règle introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (archived === (r.archivedAt !== null)) return;
  await dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `redevance:${r.establishmentId}`);
    if (!archived) await assertNoTwin(tx, ctx, r, r.id);
    await assertRuleOpen(
      tx,
      ctx,
      r.establishmentId,
      r.validFrom,
      r.validTo ?? FOREVER,
      archived
        ? "Pour arrêter cette règle sans toucher aux mois clôturés, donnez-lui une date de fin."
        : "Ajoutez plutôt une nouvelle règle qui commence après le mois clôturé.",
    );
    await tx
      .update(F)
      .set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() })
      .where(eq(F.id, r.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: archived ? "fee_rule.archive" : "fee_rule.restore",
      entityType: "fee_rule",
      entityId: r.id,
    });
  });
}

interface SeenSale {
  establishmentId: string;
  channel: string | null;
  paymentMethod: string | null;
  n: number;
  ttc: string;
}
/** Ventes additionnées par établissement, canal et moyen de paiement ; un groupe vidé par ses paiements disparaît. */
function seenSales(rows: readonly SeenSale[]): SeenSale[] {
  const out = new Map<string, SeenSale>();
  for (const { establishmentId, channel, paymentMethod, n, ttc } of rows) {
    const k = JSON.stringify([establishmentId, channel, paymentMethod]);
    const x = out.get(k);
    out.set(k, {
      establishmentId,
      channel,
      paymentMethod,
      n: (x?.n ?? 0) + n,
      ttc: Money.of(x?.ttc ?? "0")
        .add(Money.of(ttc))
        .amount.toFixed(),
    });
  }
  return [...out.values()].filter((x) => x.n > 0);
}

/**
 * Aperçu d'une période : assiette et charge estimée par règle (avant remplacement par une charge réelle), et plateformes
 * détectées dans les ventes des 90 derniers jours sans règle (moyen de paiement reconnu, ou canal livraison / à emporter).
 */
export async function feeOverview(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "finance.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  if (!establishmentIds.length) return { detail: [], detected: [] };
  const rules = await feeRulesUnchecked(ctx, establishmentIds, dbx);
  const S = schema.salesEntries;
  // Additionné en base : une ligne par jour, canal et moyen de paiement, au lieu d'une ligne par article vendu.
  const sales = await dbx
    .select({
      establishmentId: S.establishmentId,
      businessDate: S.businessDate,
      amountHt: sql<string>`sum(${S.amountHt})::text`,
      amountTtc: sql<string>`sum(${S.amountTtc})::text`,
      channel: S.channel,
      paymentMethod: S.paymentMethod,
    })
    .from(S)
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        inArray(S.establishmentId, establishmentIds),
        gte(S.businessDate, period.from),
        lte(S.businessDate, period.to),
      ),
    )
    .groupBy(S.establishmentId, S.businessDate, S.channel, S.paymentMethod);
  const byTicket = await platformPaidSales(ctx, establishmentIds, period, paymentsOfRules(rules), dbx);
  const { detail } = estimateFees({ rules, sales: [...sales, ...byTicket], real: [], period });

  const since = addDays(today, -90);
  const lines = await dbx
    .select({
      establishmentId: S.establishmentId,
      channel: S.channel,
      paymentMethod: S.paymentMethod,
      n: sql<number>`count(*)::int`,
      ttc: sql<string>`sum(${S.amountTtc})`,
    })
    .from(S)
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        inArray(S.establishmentId, establishmentIds),
        gte(S.businessDate, since),
        lte(S.businessDate, today),
      ),
    )
    .groupBy(S.establishmentId, S.channel, S.paymentMethod);
  const seen = seenSales([
    ...lines.map((x) => ({ ...x, ttc: x.ttc ?? "0" })),
    ...(
      await platformPaidSales(
        ctx,
        establishmentIds,
        { from: since, to: today },
        KNOWN_PLATFORMS.map((p) => p.key),
        dbx,
      )
    ).map((x) => ({ ...x, ttc: x.amountTtc })),
  ]);
  const detected: {
    establishmentId: string;
    label: string;
    matchPayment: string | null;
    matchChannel: string | null;
    typicalPct: string;
    tickets: number;
    amountTtc: string;
    /** Début proposé : 1er janvier, ou lendemain du dernier mois clôturé de l'année. */
    validFrom: string;
  }[] = [];
  const newYear = `${today.slice(0, 4)}-01-01`;
  for (const est of establishmentIds) {
    const lastClosed = (await closedMonthsIn(dbx, ctx.organizationId, est, newYear, today)).at(-1);
    const validFrom = lastClosed ? addDays(monthBounds(lastClosed).to, 1) : newYear;
    const mine = rules.filter((r) => r.establishmentId === est && r.kind === "plateforme");
    for (const p of KNOWN_PLATFORMS) {
      const rows = seen.filter(
        (x) => x.establishmentId === est && x.paymentMethod && x.paymentMethod.toLowerCase().includes(p.key),
      );
      if (!rows.length || mine.some((r) => rows.some((x) => saleMatchesRule(r, x)))) continue;
      detected.push({
        establishmentId: est,
        label: p.label,
        matchPayment: p.key,
        matchChannel: null,
        typicalPct: p.typicalPct,
        tickets: rows.reduce((a, x) => a + x.n, 0),
        amountTtc: Money.sum(rows.map((x) => Money.of(x.ttc ?? "0")))
          .round()
          .toFixed(),
        validFrom,
      });
    }
    for (const ch of ["livraison", "click_collect"] as const) {
      const rows = seen.filter(
        (x) =>
          x.establishmentId === est &&
          x.channel === ch &&
          !(x.paymentMethod && KNOWN_PLATFORMS.some((p) => x.paymentMethod!.toLowerCase().includes(p.key))),
      );
      if (!rows.length || mine.some((r) => rows.some((x) => saleMatchesRule(r, x)))) continue;
      detected.push({
        establishmentId: est,
        label: ch === "livraison" ? "Livraison (plateforme à préciser)" : "Click & collect",
        matchPayment: null,
        matchChannel: ch,
        typicalPct: "0",
        tickets: rows.reduce((a, x) => a + x.n, 0),
        amountTtc: Money.sum(rows.map((x) => Money.of(x.ttc ?? "0")))
          .round()
          .toFixed(),
        validFrom,
      });
    }
  }
  return { detail, detected };
}
