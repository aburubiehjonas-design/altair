/**
 * Correspondance produit vendu → fiche technique (v0.84, FIN-STOCK-004, ADR-088).
 * Clé = libellé produit normalisé des ventes au format v2 ; une correspondance peut aussi porter le code article de la caisse
 * (colonne facultative code_article, K-117), prioritaire sur le libellé. Niveau organisation,
 * appliquée À LA LECTURE : changer une correspondance requalifie aussi le passé, ce qui est tracé au journal d'audit.
 * Aucune vente n'est modifiée ; Cashpad n'est jamais appelé.
 *
 * Droits : lecture « recipes.view » ; écriture « recipes.manage » réservée aux membres sans restriction d'établissement.
 * Les montants de vente ne sont renvoyés qu'avec « sales.view » (le chef voit libellés et quantités, pas le CA).
 */
import { pushTo } from "@/lib/cache/memo";
import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { allFor, mapLimit } from "@/lib/db/concurrency";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { pluriel } from "@/lib/format/pluriel";
import { and, asc, eq, gte, inArray, isNotNull, lte, max, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { PermissionDeniedError, assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  D,
  EXPLODE_FAILURE_LABEL,
  Money,
  addDays,
  coveragePct,
  graphAsOf,
  mappingAt,
  mergeTheoretical,
  normalizeLabelKey,
  theoreticalConsumption,
  versionSegments,
  type ExplodeFailure,
  type Figure,
  type Period,
  type ProductMappingInput,
} from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { recipeGraphMaps } from "@/lib/services/purchasing/recipes";
import { DomainError } from "@/lib/errors";
import { matchSoldProductsByName, type NameMatch } from "@/lib/finance/sales-name-match";
import { isCalendarDay } from "@/lib/format/date-heure";

export class SalesRecipeError extends DomainError {}

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isoDate = (v: string) => isCalendarDay(v);

function assertOrgWide(ctx: AccessContext) {
  assertPermission(ctx, "recipes.manage");
  if (ctx.establishmentIds !== null) throw new PermissionDeniedError("establishment");
}

async function orgIsDemo(ctx: AccessContext, dbx: DB) {
  const [o] = await dbx
    .select({ d: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  return !!o?.d;
}

/**
 * Ventes de la fenêtre [from ; to] : lignes v2 avec produit et quantité regroupées par libellé (montants en chaînes décimales),
 * total HT et nombre de toutes les lignes (v1 compris, base de la couverture). Ne vérifie aucun droit : l'appelant le fait.
 */
export async function soldQuantitiesUnchecked(
  ctx: AccessContext,
  establishmentIds: readonly string[],
  from: string,
  to: string,
  dbx: DB = defaultDb,
) {
  const org = ctx.organizationId,
    read = () => soldQuantitiesUncached(ctx, establishmentIds, from, to, dbx);
  if (dbx !== defaultDb || !establishmentIds.length || from > to) return read();
  const B = schema.salesImportBatches;
  return KEPT_SOLD.lire(
    `${org}|${[...establishmentIds].sort().join()}|${from}|${to}`,
    () =>
      empreinteDe(dbx, [
        { suivie: "sales_entries", org, scopes: establishmentIds, jours: { from, to } },
        { table: B, where: and(eq(B.organizationId, org), inArray(B.establishmentId, [...establishmentIds])) },
      ]),
    read,
  );
}
/** Relues seulement quand une vente ou un import a changé (vitesse, tour 29). */
const KEPT_SOLD = new LectureGardee<Awaited<ReturnType<typeof soldQuantitiesUncached>>>((v) => v.sold.length, 60_000);

async function soldQuantitiesUncached(
  ctx: AccessContext,
  establishmentIds: readonly string[],
  from: string,
  to: string,
  dbx: DB,
) {
  if (!establishmentIds.length || from > to)
    return {
      sold: [] as {
        label: string;
        code: string | null;
        quantity: string;
        amountHt: string;
        lines: number;
        lastSale: string;
      }[],
      totalHt: "0",
      lineCount: 0,
      lastSyncAt: null as string | null,
    };
  const S = schema.salesEntries;
  const where = and(
    eq(S.organizationId, ctx.organizationId),
    inArray(S.establishmentId, [...establishmentIds]),
    gte(S.businessDate, from),
    lte(S.businessDate, to),
  );
  const [rows, [tot], [sync]] = await allFor(dbx, [
    () =>
      dbx
        .select({
          label: S.product,
          code: S.productCode,
          quantity: sql<string>`sum(${S.quantity})::text`,
          amountHt: sql<string>`sum(${S.amountHt})::text`,
          lines: sql<number>`count(*)::int`,
          lastSale: sql<string>`max(${S.businessDate})::text`,
        })
        .from(S)
        .where(
          and(
            where,
            eq(S.formatVersion, 2),
            isNotNull(S.product),
            sql`btrim(${S.product}) <> ''`,
            isNotNull(S.quantity),
          ),
        )
        .groupBy(S.product, S.productCode),
    () =>
      dbx
        .select({ ht: sql<string>`coalesce(sum(${S.amountHt}), 0)::text`, n: sql<number>`count(*)::int` })
        .from(S)
        .where(where),
    () =>
      dbx
        .select({ at: max(schema.salesImportBatches.createdAt) })
        .from(schema.salesImportBatches)
        .where(
          and(
            eq(schema.salesImportBatches.organizationId, ctx.organizationId),
            inArray(schema.salesImportBatches.establishmentId, [...establishmentIds]),
            eq(schema.salesImportBatches.status, "completed"),
          ),
        ),
  ]);
  return {
    sold: rows.map((r) => ({
      label: r.label!,
      code: r.code,
      quantity: r.quantity,
      amountHt: r.amountHt,
      lines: r.lines,
      lastSale: r.lastSale,
    })),
    totalHt: tot?.ht ?? "0",
    lineCount: tot?.n ?? 0,
    lastSyncAt: sync?.at ? new Date(sync.at).toISOString() : null,
  };
}

async function mappingsUnchecked(ctx: AccessContext, dbx: DB) {
  const M = schema.salesProductRecipes;
  return dbx.select().from(M).where(eq(M.organizationId, ctx.organizationId)).orderBy(asc(M.matchLabel));
}

async function mappingHistoryUnchecked(ctx: AccessContext, from: string, dbx: DB) {
  const H = schema.salesProductRecipeHistory;
  return dbx
    .select()
    .from(H)
    .where(and(eq(H.organizationId, ctx.organizationId), gte(H.validUntil, from)));
}

/**
 * Consommation théorique (FIN-STOCK-004) des établissements sur [from ; to], à partir des ventes, des correspondances
 * et de la composition des fiches en vigueur chaque jour de vente (versions, K-115). Ne vérifie aucun droit : l'appelant vérifie stock.view ou recipes.view
 * et chaque établissement.
 */
export async function computeTheoreticalUnchecked(
  ctx: AccessContext,
  establishmentIds: readonly string[],
  from: string,
  to: string,
  dbx: DB = defaultDb,
) {
  const [mappings, maps, history] = await allFor(dbx, [
    () => mappingsUnchecked(ctx, dbx),
    () => recipeGraphMaps(ctx, dbx),
    () => mappingHistoryUnchecked(ctx, from, dbx),
  ]);
  const current = new Map<string, ProductMappingInput>(
    mappings.map((m) => [m.matchKey, { recipeId: m.recipeId, portionsPerSale: m.portionsPerSale }]),
  );
  const histByKey = new Map<string, typeof history>();
  for (const h of history) pushTo(histByKey, h.matchKey, h);
  /** Correspondances en vigueur le jour `day` (historique des changements datés, sinon l'actuelle). */
  const mappingsAt = (day: string) => {
    if (!histByKey.size) return current;
    const m = new Map(current);
    for (const [key, hs] of histByKey) {
      const v = mappingAt(current.get(key), hs, day, (h) => ({
        recipeId: h.recipeId,
        portionsPerSale: h.portionsPerSale,
      }));
      if (v) m.set(key, v);
      else m.delete(key);
    }
    return m;
  };
  const byCode = new Map(mappings.filter((m) => m.matchCode).map((m) => [m.matchCode!, m.matchLabel]));
  // Fiches versionnées (K-115) : la fenêtre est découpée aux dates de changement de composition, chaque tranche
  // appliquant la version en vigueur. Une seule tranche (et une seule requête) si aucune fiche n'a changé dans la fenêtre.
  // Correspondances datées : la veille de chaque changement clôt une tranche (effectiveFrom = lendemain du validUntil).
  const segments = versionSegments(
    [...[...maps.versions.values()].flat(), ...history.map((h) => ({ effectiveFrom: addDays(h.validUntil, 1) }))],
    from,
    to,
  );
  const parts = await mapLimit(dbx, segments, 5, async (seg) => {
    const raw = await soldQuantitiesUnchecked(ctx, establishmentIds, seg.from, seg.to, dbx);
    // Code article (K-117) : une vente dont le code est associé suit la correspondance de ce code, même renommée en caisse.
    const sold = raw.sold.map((x) => (x.code && byCode.has(x.code) ? { ...x, label: byCode.get(x.code)! } : x));
    const graph = graphAsOf(maps.graph, maps.versions, seg.from);
    return {
      sales: { ...raw, sold },
      theoretical: theoreticalConsumption({
        sold,
        totalHt: raw.totalHt,
        lineCount: raw.lineCount,
        mappings: mappingsAt(seg.from),
        graph,
        items: maps.items,
      }),
      graph,
      period: seg,
    };
  });
  const theoretical = mergeTheoretical(parts.map((p) => p.theoretical));
  const sales = {
    sold: parts.flatMap((p) => p.sales.sold),
    totalHt: Money.sum(parts.map((p) => Money.of(p.sales.totalHt))).toFixed(),
    lineCount: parts.reduce((n, p) => n + p.sales.lineCount, 0),
    lastSyncAt: parts[0]?.sales.lastSyncAt ?? null,
  };
  return {
    theoretical,
    sales,
    mappings,
    recipes: maps.recipes,
    period: { from, to } as Period,
    segments: parts.map((p) => ({ period: p.period, graph: p.graph, mapped: p.theoretical.mapped })),
    versioned: segments.length > 1,
  };
}

export const COVERAGE_FORMULA =
  "HT des lignes vendues associées à une fiche calculable ou déclarées hors stock ÷ HT de toutes les lignes de vente de la période (v1 compris)";
export const THEORETICAL_MENTION =
  "Estimation de gestion, pas une écriture de stock : ventes × fiches techniques (composition en vigueur le jour de la vente).";

/** Figure « Couverture des ventes par les fiches » (percent). Sans vente : « Donnée manquante », jamais 0. */
export async function coverageFigure(
  ctx: AccessContext,
  r: Awaited<ReturnType<typeof computeTheoreticalUnchecked>> | null,
  period: Period,
  extra: { warnings?: string[] } = {},
  dbx: DB = defaultDb,
): Promise<Figure> {
  const c = r?.theoretical.coverage;
  const value = c ? coveragePct(c) : null;
  const warnings = [...(extra.warnings ?? [])];
  if (c && c.lineCount === 0)
    warnings.push("Aucune vente importée sur la période : consommation théorique « Donnée manquante ».");
  if (c && value !== null && c.reliability === "low")
    warnings.push("Moins de 80 % des ventes sont associées à une fiche : la consommation théorique est sous-estimée.");
  if (r?.theoretical.failed.length)
    warnings.push(
      `${pluriel(r.theoretical.failed.length, "produit associé")} à une fiche non calculable (boucle, unité ou profondeur).`,
    );
  return {
    key: "theoretical.coverage",
    label: "Couverture des ventes par les fiches",
    value,
    unit: "percent",
    status: value === null ? "missing" : "estimated",
    reliability: value === null ? "none" : c!.reliability,
    formula: COVERAGE_FORMULA,
    sources: [
      "Ventes importées (produit et quantité)",
      "Correspondances Ventes ↔ fiches",
      "Fiches techniques (composition en vigueur le jour de la vente)",
    ],
    period,
    lastSyncAt: r?.sales.lastSyncAt ?? null,
    computedAt: new Date().toISOString(),
    validation: "not_validated",
    evidence: [],
    warnings,
    isDemo: await orgIsDemo(ctx, dbx),
  };
}

/** Correspondances de l'organisation, avec la fiche (et son archivage). */
export async function listProductMappings(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.view");
  const M = schema.salesProductRecipes,
    R = schema.recipes;
  const rows = await dbx
    .select({ m: M, recipeName: R.name, recipeArchivedAt: R.archivedAt, recipeCourse: R.course })
    .from(M)
    .leftJoin(R, and(eq(R.id, M.recipeId), eq(R.organizationId, ctx.organizationId)))
    .where(eq(M.organizationId, ctx.organizationId))
    .orderBy(asc(M.matchLabel));
  return rows.map((r) => ({
    ...r.m,
    recipeName: r.recipeName,
    archived: !!r.recipeArchivedAt,
    course: r.recipeCourse,
    ignored: r.m.recipeId === null,
  }));
}

export type SoldProductState = "mapped" | "ignored" | "unmapped" | "failed";
export interface SoldProductRow {
  key: string;
  label: string;
  quantity: D;
  lines: number;
  lastSale: string;
  /** Code article de la caisse (K-117), s'il est fourni dans les ventes. */
  code: string | null;
  /** null sans « sales.view » (ADR-088) : le montant n'est pas communiqué. */
  amountHt: Money | null;
  state: SoldProductState;
  failure: string | null;
  mappingId: string | null;
  recipeId: string | null;
  portionsPerSale: string | null;
}

/**
 * Produits vendus (v2) des établissements sur la période, avec leur état de correspondance, la couverture et les fiches
 * non calculables. Montants seulement avec « sales.view ».
 */
export async function listSoldProducts(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "recipes.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  if (!isoDate(period.from) || !isoDate(period.to)) throw new SalesRecipeError("Période invalide.");
  const showAmounts = hasPermission(ctx, "sales.view");
  const r = await computeTheoreticalUnchecked(ctx, establishmentIds, period.from, period.to, dbx);
  const mapByKey = new Map(r.mappings.map((m) => [m.matchKey, m]));
  const failed = new Map<string, ExplodeFailure>(r.theoretical.failed.map((f) => [f.key, f.reason]));
  const agg = new Map<string, SoldProductRow>();
  for (const s of r.sales.sold) {
    const key = normalizeLabelKey(s.label);
    const m = mapByKey.get(key);
    const cur = agg.get(key);
    if (cur) {
      cur.quantity = cur.quantity.plus(s.quantity);
      cur.lines += s.lines;
      if (s.lastSale > cur.lastSale) cur.lastSale = s.lastSale;
      cur.code ??= s.code;
      if (cur.amountHt) cur.amountHt = cur.amountHt.add(Money.of(s.amountHt));
      continue;
    }
    const f = failed.get(key);
    agg.set(key, {
      key,
      label: s.label.trim(),
      code: s.code,
      quantity: new D(s.quantity),
      lines: s.lines,
      lastSale: s.lastSale,
      amountHt: showAmounts ? Money.of(s.amountHt) : null,
      state: !m ? "unmapped" : m.recipeId === null ? "ignored" : f ? "failed" : "mapped",
      failure: f ? EXPLODE_FAILURE_LABEL[f] : null,
      mappingId: m?.id ?? null,
      recipeId: m?.recipeId ?? null,
      portionsPerSale: m?.portionsPerSale ?? null,
    });
  }
  const rows = [...agg.values()].sort(
    (a, b) => b.quantity.comparedTo(a.quantity) || a.label.localeCompare(b.label, "fr"),
  );
  return {
    rows,
    showAmounts,
    hasSales: r.sales.lineCount > 0,
    hasV2: r.sales.sold.length > 0,
    coverage: await coverageFigure(ctx, r, period, {}, dbx),
  };
}

const cleanLabel = (raw: string) => {
  const v = raw.trim().replace(/\s+/g, " ");
  if (!v) throw new SalesRecipeError("Indiquez le libellé du produit vendu.");
  if (v.length > 200) throw new SalesRecipeError("Libellé trop long (200 caractères max.).");
  return v;
};

/** Portions de la fiche par unité vendue : décimal positif, 4 décimales au plus (virgule acceptée). */
export function parsePortionsPerSale(raw: string | null | undefined): string {
  const v = typedNumber(raw ?? "", "") || "1";
  if (!/^\d{1,6}(\.\d{1,4})?$/.test(v) || !new D(v).gt(0))
    throw new SalesRecipeError("Portions par vente invalides (ex. 1 ou 0,5).");
  return new D(v).toFixed(4);
}

/** Code article de la caisse (K-117) : 1 à 60 caractères, espaces de bord retirés ; vide = aucun code. */
export function parseArticleCode(raw: string | null | undefined): string | null {
  const v = (raw ?? "").trim();
  if (!v) return null;
  if (v.length > 60) throw new SalesRecipeError("Code article trop long (60 caractères max.).");
  return v;
}

/**
 * Portée d'un changement de correspondance : « toujours » (correction : toutes les ventes, passées comprises) ou une date
 * d'effet (les ventes d'avant gardent l'ancienne association, conservée dans l'historique).
 */
export type MappingScope = "toujours" | { from: string };
const parisToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
export function parseMappingScope(v: string | null | undefined): MappingScope {
  if (!v || v === "toujours") return "toujours";
  if (v === "aujourdhui") return { from: parisToday() };
  if (isCalendarDay(v)) {
    if (v > parisToday()) throw new SalesRecipeError("La date d'effet ne peut pas être dans le futur.");
    return { from: v };
  }
  throw new SalesRecipeError("Portée du changement invalide.");
}

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
/** Conserve l'association d'avant un changement daté (jamais deux fois pour la même veille : la plus ancienne reste). */
async function keepHistory(
  tx: Tx,
  ctx: AccessContext,
  before: typeof schema.salesProductRecipes.$inferSelect,
  scope: MappingScope,
) {
  const H = schema.salesProductRecipeHistory;
  // Correction « toutes les ventes » : l'ancien historique de ce produit ne s'applique plus.
  if (scope === "toujours") {
    await tx.delete(H).where(and(eq(H.organizationId, ctx.organizationId), eq(H.matchKey, before.matchKey)));
    return null;
  }
  const validUntil = addDays(scope.from, -1);
  const [last] = await tx
    .select({ v: max(H.validUntil) })
    .from(H)
    .where(and(eq(H.organizationId, ctx.organizationId), eq(H.matchKey, before.matchKey)));
  if (last?.v && last.v > validUntil)
    throw new SalesRecipeError(
      `Un changement est déjà daté du ${addDays(last.v, 1).split("-").reverse().join("/")} : choisissez une date d'effet postérieure, ou « toutes les ventes ».`,
    );
  const r = await tx
    .insert(H)
    .values({
      organizationId: ctx.organizationId,
      matchKey: before.matchKey,
      matchLabel: before.matchLabel,
      recipeId: before.recipeId,
      portionsPerSale: before.portionsPerSale,
      validUntil,
      createdBy: ctx.userId,
    })
    .onConflictDoNothing()
    .returning({ id: H.id });
  return r.length ? validUntil : null;
}

async function upsertMapping(
  ctx: AccessContext,
  label: string,
  recipeId: string | null,
  portionsPerSale: string | null,
  code: string | null | undefined,
  dbx: DB,
  scope: MappingScope = "toujours",
) {
  const key = normalizeLabelKey(label);
  const M = schema.salesProductRecipes;
  return dbx.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(M)
      .where(and(eq(M.organizationId, ctx.organizationId), eq(M.matchKey, key)))
      .for("update");
    const changed = !!before && (before.recipeId !== recipeId || !sameQty(before.portionsPerSale, portionsPerSale));
    const keptUntil = changed ? await keepHistory(tx, ctx, before!, scope) : null;
    // undefined = code inchangé ; null = retirer le code.
    const matchCode = code === undefined ? (before?.matchCode ?? null) : code;
    if (matchCode) {
      const [other] = await tx
        .select({ id: M.id, label: M.matchLabel })
        .from(M)
        .where(and(eq(M.organizationId, ctx.organizationId), eq(M.matchCode, matchCode)));
      if (other && other.id !== before?.id)
        throw new SalesRecipeError(`Le code article « ${matchCode} » est déjà associé à « ${other.label} ».`);
    }
    const [row] = await tx
      .insert(M)
      .values({
        organizationId: ctx.organizationId,
        matchKey: key,
        matchLabel: label,
        recipeId,
        portionsPerSale,
        matchCode,
        createdBy: ctx.userId,
      })
      .onConflictDoUpdate({
        target: [M.organizationId, M.matchKey],
        set: { matchLabel: label, recipeId, portionsPerSale, matchCode, updatedBy: ctx.userId, updatedAt: new Date() },
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: recipeId === null ? "sales.product_recipe.ignore" : "sales.product_recipe.set",
      entityType: "sales_product_recipe",
      entityId: row!.id,
      before: before
        ? {
            label: before.matchLabel,
            recipeId: before.recipeId,
            portionsPerSale: before.portionsPerSale,
            code: before.matchCode,
          }
        : undefined,
      after: {
        label,
        key,
        recipeId,
        portionsPerSale,
        code: matchCode,
        ...(keptUntil ? { previousValidUntil: keptUntil } : {}),
      },
    });
    // Association supprimée puis refaite : les ventes d'avant la suppression gardent l'ancienne, l'écran le dit (C03-333).
    const H = schema.salesProductRecipeHistory;
    const [older] = before
      ? []
      : await tx
          .select({ v: max(H.validUntil) })
          .from(H)
          .where(and(eq(H.organizationId, ctx.organizationId), eq(H.matchKey, key)));
    return { ...row!, olderUntil: older?.v ?? null };
  });
}

/** Correspondance déjà enregistrée pour ce libellé, ou texte vide. */
export async function mappingIdOf(ctx: AccessContext, label: string, dbx: DB = defaultDb): Promise<string> {
  assertOrgWide(ctx);
  const M = schema.salesProductRecipes;
  const [m] = await dbx
    .select({ id: M.id })
    .from(M)
    .where(and(eq(M.organizationId, ctx.organizationId), eq(M.matchKey, normalizeLabelKey(label))));
  return m?.id ?? "";
}

/** Associe un produit vendu à une fiche (non archivée) de l'organisation. Remplace la correspondance existante. */
const sameQty = (a: string | null, b: string | null) => (a === null || b === null ? a === b : new D(a).eq(b));

export async function setProductMapping(
  ctx: AccessContext,
  input: {
    label: string;
    recipeId: string;
    portionsPerSale?: string | null;
    code?: string | null;
    scope?: MappingScope;
  },
  dbx: DB = defaultDb,
) {
  assertOrgWide(ctx);
  const label = cleanLabel(input.label);
  if (!isUuid(input.recipeId)) throw new SalesRecipeError("Choisissez une fiche technique.");
  const [r] = await dbx
    .select({ id: schema.recipes.id, archivedAt: schema.recipes.archivedAt, course: schema.recipes.course })
    .from(schema.recipes)
    .where(and(eq(schema.recipes.id, input.recipeId), eq(schema.recipes.organizationId, ctx.organizationId)));
  if (!r) throw new SalesRecipeError("Fiche technique introuvable.", { code: "introuvable" });
  if (r.archivedAt) throw new SalesRecipeError("Cette fiche est archivée : restaurez-la avant de l'associer.");
  return upsertMapping(
    ctx,
    label,
    r.id,
    parsePortionsPerSale(input.portionsPerSale),
    input.code === undefined ? undefined : parseArticleCode(input.code),
    dbx,
    input.scope,
  );
}

/** Déclare un produit vendu « hors stock » (supplément, service, carte cadeau…) : il compte comme couvert, sans consommation. */
export async function ignoreProduct(
  ctx: AccessContext,
  rawLabel: string,
  dbx: DB = defaultDb,
  code?: string | null,
  scope: MappingScope = "toujours",
) {
  assertOrgWide(ctx);
  return upsertMapping(
    ctx,
    cleanLabel(rawLabel),
    null,
    null,
    code === undefined ? undefined : parseArticleCode(code),
    dbx,
    scope,
  );
}

export async function deleteProductMapping(
  ctx: AccessContext,
  id: string,
  dbx: DB = defaultDb,
  scope: MappingScope = "toujours",
) {
  assertOrgWide(ctx);
  if (!isUuid(id)) throw new SalesRecipeError("Correspondance introuvable.", { code: "introuvable" });
  const M = schema.salesProductRecipes;
  const [m] = await dbx
    .select()
    .from(M)
    .where(and(eq(M.id, id), eq(M.organizationId, ctx.organizationId)));
  if (!m) throw new SalesRecipeError("Correspondance introuvable.", { code: "introuvable" });
  await dbx.transaction(async (tx) => {
    const keptUntil = await keepHistory(tx, ctx, m, scope);
    await tx.delete(M).where(and(eq(M.id, m.id), eq(M.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "sales.product_recipe.delete",
      entityType: "sales_product_recipe",
      entityId: m.id,
      before: { label: m.matchLabel, key: m.matchKey, recipeId: m.recipeId, portionsPerSale: m.portionsPerSale },
      ...(keptUntil ? { after: { previousValidUntil: keptUntil } } : {}),
    });
  });
}

/**
 * Produits vendus sans fiche qui ont une fiche du même nom (liaison par le nom, 20/12/2026). Lecture seule : recipes.view.
 */
export async function nameLinkProposals(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
): Promise<NameMatch[]> {
  const sold = await listSoldProducts(ctx, establishmentIds, period, dbx);
  const unmapped = sold.rows.filter((r) => r.state === "unmapped");
  if (!unmapped.length) return [];
  const recipes = await dbx
    .select({ id: schema.recipes.id, name: schema.recipes.name, course: schema.recipes.course })
    .from(schema.recipes)
    .where(and(eq(schema.recipes.organizationId, ctx.organizationId), sql`${schema.recipes.archivedAt} IS NULL`));
  return matchSoldProductsByName(unmapped, recipes);
}

/**
 * Relie d'un clic chaque produit vendu sans fiche à la fiche du même nom (1 portion par vente, appliqué aussi aux ventes
 * passées). Chaque liaison passe par `setProductMapping` (droits, contrôles, historique, audit « sales.product_recipe.set »).
 */
export async function applyNameLinks(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
): Promise<{ linked: number }> {
  assertOrgWide(ctx);
  const proposals = await nameLinkProposals(ctx, establishmentIds, period, dbx);
  for (const m of proposals)
    await setProductMapping(
      ctx,
      {
        label: m.label,
        recipeId: m.recipeId,
        portionsPerSale: "1",
        ...(m.code ? { code: m.code } : {}),
        scope: "toujours",
      },
      dbx,
    );
  return { linked: proposals.length };
}
