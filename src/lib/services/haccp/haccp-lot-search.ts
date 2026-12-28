/**
 * Traçabilité d'un lot (v0.136) : à partir d'un n° de lot (ou d'un nom de produit), retrouve d'un coup le contrôle à réception,
 * les étiquettes photographiées et le lot à date limite du stock, pour répondre à un rappel produit sans fouiller.
 * HX-07 (audit v0.610) : retrouve aussi les étiquettes cuisine (préparations, entames, décongélations) :
 * - directement, par leur n° de lot interne ou le lot fournisseur noté à l'impression ;
 * - par lien, pour chaque lot trouvé : préparations du même site, fabriquées pendant la vie du lot, dont la liste
 *   d'ingrédients contient le produit, ou dont le nom est la production notée sur la photo d'étiquette. Ce lien est une
 *   présomption à vérifier (affichée comme telle), jamais présenté comme certain.
 * Lecture seule ; droits HACCP (haccp.view) ; les données du stock affichées sont celles du lot (jamais de prix).
 */
import { rangerParNom } from "@/lib/format/ordre";
import { sansAccent, trouve } from "@/lib/format/sans-accent";
import { and, desc, eq, gte, inArray, isNull, lt, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { lotDuCode } from "@/lib/stock/gs1";
import { lotPattern, normalizeLot } from "@/lib/haccp/lot-number";
import { contient, contientMots } from "@/lib/db/contient";
import { lotContient } from "@/lib/db/lot-contient";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { sortiesNotees, type SortieNotee } from "@/lib/services/haccp/haccp-sorties";
import { requireEstablishment } from "@/lib/services/core/scope";
import { UNIDENTIFIED_TRACE_LABEL } from "@/lib/services/haccp/haccp-trace";

const DAY = 86_400_000;
/** Fenêtre de fabrication rattachée à un lot : de la veille de l'arrivée à la date limite (+1 j), 15 jours sans date. */
function lotWindow(at: Date, dlc: string | null): { from: Date; to: Date } {
  const from = new Date(at.getTime() - DAY);
  const to = dlc ? new Date(Date.parse(`${dlc}T00:00:00Z`) + 2 * DAY) : new Date(at.getTime() + 15 * DAY);
  return { from, to: to > from ? to : new Date(from.getTime() + 2 * DAY) };
}
export type PreparationLink = "lot" | "ingredient" | "production";
const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Lignes lues par registre. Au-delà, `incomplete` le dit : un rappel ne doit jamais oublier un site en silence. */
const MAX_PER_REGISTER = 1000;
/** Lots trouvés dont on cherche les préparations liées, en une seule requête. */
const MAX_SOURCES = 200;

/**
 * C01-304 : photos d'étiquettes prises en rafale et jamais complétées. Leur lot n'est écrit nulle part : la recherche ne peut
 * pas les trouver, la page le dit au lieu de laisser croire que tout a été regardé.
 */
export async function unidentifiedPhotos(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  if (!establishmentIds.length) return [];
  const TL = schema.traceLabels,
    E = schema.establishments;
  return dbx
    .select({ establishmentId: E.id, establishmentName: E.name, n: sql<number>`count(*)::int` })
    .from(TL)
    .innerJoin(E, eq(E.id, TL.establishmentId))
    .where(
      and(
        eq(TL.organizationId, ctx.organizationId),
        inArray(TL.establishmentId, establishmentIds),
        isNull(TL.cancelledAt),
        eq(TL.productLabel, UNIDENTIFIED_TRACE_LABEL),
        sql`EXISTS (SELECT 1 FROM trace_label_photos p WHERE p.trace_label_id = ${TL.id} AND p.removed_at IS NULL)`,
      ),
    )
    .groupBy(E.id, E.name)
    .orderBy(E.name)
    .then((l) => rangerParNom(l, (x) => x.establishmentName));
}

const RL = schema.receptionControlLines,
  RC = schema.receptionControls,
  TL = schema.traceLabels,
  L = schema.stockExpiryLots,
  K = schema.kitchenLabels;
const kitchenCols = {
  id: K.id,
  traceLabelId: K.traceLabelId,
  establishmentId: K.establishmentId,
  kind: K.kind,
  productLabel: K.productLabel,
  lotNumber: K.lotNumber,
  supplierLot: K.supplierLot,
  producedAt: K.producedAt,
  dlc: K.dlc,
  establishmentName: schema.establishments.name,
};

type Recherche = {
  ctx: AccessContext;
  establishmentIds: string[];
  q: string;
  dbx: DB;
  max: number;
  lotIs: (col: SQLWrapper) => SQL;
  /** Les n° de lot passent avant les noms de produit. */
  byLot: (col: SQLWrapper) => SQL;
};
type Trouves = {
  receptions: Awaited<ReturnType<typeof lireReceptions>>;
  labels: Awaited<ReturnType<typeof lireEtiquettes>>;
  lots: Awaited<ReturnType<typeof lireStock>>;
  direct: Awaited<ReturnType<typeof lireCuisine>>;
};
type Source = { establishmentId: string; product: string; production: string | null; at: Date; dlc: string | null };
type Preparation = Trouves["direct"][number] & { link: PreparationLink; via: string | null };

/** Contrôles à réception. */
const lireReceptions = ({ ctx, establishmentIds, q, dbx, max, lotIs, byLot }: Recherche) =>
  dbx
    .select({
      line: RL,
      controlId: RC.id,
      receivedAt: RC.receivedAt,
      supplierName: RC.supplierName,
      decision: RC.decision,
      establishmentId: RC.establishmentId,
      establishmentName: schema.establishments.name,
    })
    .from(RL)
    .innerJoin(RC, eq(RC.id, RL.controlId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, RC.establishmentId))
    .where(
      and(
        eq(RC.organizationId, ctx.organizationId),
        inArray(RC.establishmentId, establishmentIds),
        isNull(RC.cancelledAt),
        or(lotIs(RL.lotNumber), contient(RL.label, like(q)), contientMots([RL.label], q)),
      ),
    )
    .orderBy(byLot(RL.lotNumber), desc(RC.receivedAt))
    .limit(max + 1);

/** Étiquettes photographiées. */
const lireEtiquettes = ({ ctx, establishmentIds, q, dbx, max, lotIs, byLot }: Recherche) =>
  dbx
    .select({
      id: TL.id,
      takenAt: TL.takenAt,
      productLabel: TL.productLabel,
      brand: TL.brand,
      lotNumber: TL.lotNumber,
      dlc: TL.dlc,
      usage: TL.usage,
      supplierName: TL.supplierName,
      // C01-303 : les photos ont leur table depuis la v0.249 ; l'ancienne colonne, toujours vide, cachait le lien « photo ».
      hasPhoto: sql<boolean>`EXISTS (SELECT 1 FROM trace_label_photos p WHERE p.trace_label_id = ${TL.id} AND p.removed_at IS NULL)`,
      productionName: TL.productionName,
      establishmentId: TL.establishmentId,
      establishmentName: schema.establishments.name,
    })
    .from(TL)
    .innerJoin(schema.establishments, eq(schema.establishments.id, TL.establishmentId))
    .where(
      and(
        eq(TL.organizationId, ctx.organizationId),
        inArray(TL.establishmentId, establishmentIds),
        isNull(TL.cancelledAt),
        or(lotIs(TL.lotNumber), contient(TL.productLabel, like(q)), contientMots([TL.productLabel], q)),
      ),
    )
    .orderBy(byLot(TL.lotNumber), desc(TL.takenAt))
    .limit(max + 1);

/** Lots à date limite du stock. */
const lireStock = ({ ctx, establishmentIds, q, dbx, max, lotIs, byLot }: Recherche) =>
  dbx
    .select({
      id: L.id,
      item: schema.purchaseItems.name,
      kind: L.kind,
      expiresOn: L.expiresOn,
      receivedOn: L.receivedOn,
      lotNumber: L.lotNumber,
      closedReason: L.closedReason,
      establishmentId: L.establishmentId,
      establishmentName: schema.establishments.name,
    })
    .from(L)
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, L.itemId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, L.establishmentId))
    .where(
      and(
        eq(L.organizationId, ctx.organizationId),
        inArray(L.establishmentId, establishmentIds),
        or(
          lotIs(L.lotNumber),
          contient(schema.purchaseItems.name, like(q)),
          contientMots([schema.purchaseItems.name], q),
        ),
      ),
    )
    .orderBy(byLot(L.lotNumber), desc(L.receivedOn))
    .limit(max + 1);

/** Étiquettes cuisine portant ce n° de lot (interne ou fournisseur). */
const lireCuisine = ({ ctx, establishmentIds, dbx, max, lotIs }: Recherche) =>
  dbx
    .select(kitchenCols)
    .from(K)
    .innerJoin(schema.establishments, eq(schema.establishments.id, K.establishmentId))
    .where(
      and(
        eq(K.organizationId, ctx.organizationId),
        inArray(K.establishmentId, establishmentIds),
        isNull(K.cancelledAt),
        or(lotIs(K.lotNumber), lotIs(K.supplierLot)),
      ),
    )
    .orderBy(desc(K.producedAt))
    .limit(max + 1);

/** Lots trouvés par leur n° (pas par le nom) : chacun donne un produit, un site et une fenêtre de fabrication. */
function sourcesDe(q: string, { receptions, labels, lots, direct }: Trouves): Source[] {
  const pattern = lotPattern(q);
  const lotRe = pattern ? new RegExp(pattern) : null;
  const hit = (v: string | null) => !!v && (trouve(v, q) || !!lotRe?.test(normalizeLot(v) ?? ""));
  const found: Source[] = [
    ...receptions
      .filter((r) => hit(r.line.lotNumber))
      .map((r) => ({
        establishmentId: r.establishmentId,
        product: r.line.label,
        production: null,
        at: new Date(r.receivedAt),
        dlc: r.line.dlc,
      })),
    ...labels
      .filter((l) => hit(l.lotNumber))
      .map((l) => ({
        establishmentId: l.establishmentId,
        product: l.productLabel,
        production: l.productionName,
        at: new Date(l.takenAt),
        dlc: l.dlc,
      })),
    ...lots
      .filter((l) => hit(l.lotNumber))
      .map((l) => ({
        establishmentId: l.establishmentId,
        product: l.item,
        production: null,
        at: new Date(`${l.receivedOn}T00:00:00Z`),
        dlc: l.expiresOn,
      })),
    ...direct
      // C12-312 : une préparation maison (sauce, fond) est aussi l'ingrédient d'un plat ; son propre n° mène à ces plats.
      .filter((k) => hit(k.supplierLot) || hit(k.lotNumber))
      .map((k) => ({
        establishmentId: k.establishmentId,
        product: k.productLabel,
        production: null,
        at: new Date(k.producedAt),
        dlc: k.dlc,
      })),
  ];
  // Même produit, même site, même jour : une seule recherche de préparations.
  return [
    ...new Map(
      found.map((x) => [
        [x.establishmentId, x.product.trim().toLowerCase(), x.production, x.at.toISOString().slice(0, 10), x.dlc].join(
          "|",
        ),
        x,
      ]),
    ).values(),
  ];
}

/** Préparations du même site, fabriquées pendant la vie d'un des lots : présomption par l'ingrédient ou par la production notée. */
function lirePreparationsLiees({ ctx, establishmentIds, dbx, max }: Recherche, sources: Source[]) {
  const conds: SQL[] = sources.map((src) => {
    const w = lotWindow(src.at, src.dlc);
    const product = `%${src.product.trim().replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const byIngredient = sql`EXISTS (SELECT 1 FROM jsonb_path_query(${K.ingredients}, 'lax $.**.name') AS n(v) WHERE ${contient(sql`(n.v #>> '{}')`, product)})`;
    const byProduction = src.production
      ? sql`lower(${K.productLabel}) = ${src.production.trim().toLowerCase()}`
      : sql`false`;
    return and(
      eq(K.establishmentId, src.establishmentId),
      gte(K.producedAt, w.from),
      lt(K.producedAt, w.to),
      or(byIngredient, byProduction),
    )!;
  });
  return dbx
    .select({ ...kitchenCols, ingredients: K.ingredients })
    .from(K)
    .innerJoin(schema.establishments, eq(schema.establishments.id, K.establishmentId))
    .where(
      and(
        eq(K.organizationId, ctx.organizationId),
        inArray(K.establishmentId, establishmentIds),
        isNull(K.cancelledAt),
        eq(K.kind, "production"),
        or(...conds),
      ),
    )
    .orderBy(desc(K.producedAt))
    .limit(max + 1);
}

/** Pourquoi cette préparation est liée : le produit trouvé dans ses ingrédients, sinon la production notée sur la photo. */
function lien(ingredients: unknown, k: Trouves["direct"][number], sources: Source[]): Preparation {
  // Même comparaison que la requête : sans accents (« Crème » sur la livraison, « creme » sur la fiche).
  const names = sansAccent(JSON.stringify(ingredients));
  const ici = sources.filter((x) => x.establishmentId === k.establishmentId);
  const src = ici.find((x) => names.includes(sansAccent(JSON.stringify(x.product.trim()).slice(1, -1))));
  const nom = k.productLabel.toLowerCase();
  return src
    ? { ...k, link: "ingredient", via: src.product }
    : {
        ...k,
        link: "production",
        via: ici.find((x) => x.production?.trim().toLowerCase() === nom)?.product ?? null,
      };
}

export async function searchLot(
  ctx: AccessContext,
  establishmentIds: string[],
  query: string,
  dbx: DB = defaultDb,
  max: number = MAX_PER_REGISTER,
) {
  assertPermission(ctx, "haccp.view");
  const q = lotDuCode(query.trim()).slice(0, 60);
  if (q.length < 2 || !establishmentIds.length)
    return {
      query: q,
      receptions: [],
      labels: [],
      lots: [],
      preparations: [],
      sorties: new Map<string, SortieNotee>(),
      sites: [] as string[],
      incomplete: false,
    };
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const lotIs = (col: SQLWrapper): SQL => lotContient(col, q);
  const byLot = (col: SQLWrapper) => sql`CASE WHEN ${lotIs(col)} THEN 0 ELSE 1 END`;
  const r: Recherche = { ctx, establishmentIds, q, dbx, max, lotIs, byLot };
  // Une ligne de plus que le plafond pour savoir si la liste est coupée.
  let incomplete = false;
  const cut = <T>(rows: T[]): T[] => {
    if (rows.length > max) incomplete = true;
    return rows.slice(0, max);
  };
  const [receptions, labels, lots, direct] = await Promise.all([
    lireReceptions(r),
    lireEtiquettes(r),
    lireStock(r),
    lireCuisine(r),
  ]).then(([a, b, c, d]) => [cut(a), cut(b), cut(c), cut(d)] as const);

  const distinct = sourcesDe(q, { receptions, labels, lots, direct });
  if (distinct.length > MAX_SOURCES) incomplete = true;
  const sources = distinct.slice(0, MAX_SOURCES);

  const directIds = new Set(direct.map((k) => k.id));
  const preparations: Preparation[] = direct.map((k) => ({ ...k, link: "lot" as const, via: null }));
  if (sources.length)
    for (const { ingredients, ...k } of cut(await lirePreparationsLiees(r, sources)))
      if (!directIds.has(k.id)) preparations.push(lien(ingredients, k, sources));
  // Tour 168 : en rappel, dire tout de suite ce qui n'est plus au frigo.
  const sorties = await sortiesNotees(
    ctx,
    [...labels.map((x) => x.id), ...preparations.map((x) => x.traceLabelId)],
    dbx,
  );
  const sites = [
    ...new Set([...receptions, ...labels, ...lots, ...preparations].map((x) => x.establishmentName).filter(Boolean)),
  ].sort((a, b) => a.localeCompare(b, "fr"));
  return { query: q, receptions, labels, lots, preparations, sorties, sites, incomplete };
}
