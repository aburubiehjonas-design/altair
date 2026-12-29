/**
 * Étiquettes cuisine (v0.170) : préparation maison (DLC + composition INCO depuis la fiche technique), produit entamé
 * (DLC secondaire, ou date après ouverture d'un produit à DDM), plat témoin et décongélation (v0.399, registre de
 * décongélation), avec n° de lot automatique et PDF au format du rouleau Brother.
 * Production et entame enregistrent aussi l'étiquette de traçabilité (rappel des DLC, recherche de lot) : rien à ressaisir.
 * Droits : haccp.record pour imprimer (comptes cuisine compris, sans accès aux coûts), haccp.manage pour annuler et régler
 * les durées de conservation. Filtrage organization_id, établissement contrôlé, audit de chaque écriture.
 */
import { optLot } from "@/lib/services/haccp/haccp-commun";
import { compareNoms } from "@/lib/format/ordre";
import { loadRecipeGraphUnchecked } from "@/lib/services/purchasing/recipes-graphe";
import { DLC_TROP_LOIN, dlcTropLoin } from "@/lib/haccp/rules";
import { allFor } from "@/lib/db/concurrency";
import { and, asc, desc, eq, gte, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { fmtLabelTime, isCalendarDay } from "@/lib/format/date-heure";
import { contient, contientMots } from "@/lib/db/contient";
import { lotContient } from "@/lib/db/lot-contient";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import {
  KITCHEN_LABEL_KINDS,
  LABEL_FORMATS,
  MAX_LABEL_DAYS,
  THAW_STORAGE,
  allergensToCheck,
  buildComposition,
  formatLotNumber,
  labelDlc,
  lotPrefix,
  type CompositionItem,
  type CompositionRecipe,
  type KitchenLabelKind,
  type LabelFormat,
} from "@/lib/haccp/kitchen-labels";
import type { LabelPrint } from "@/lib/haccp/label-pdf";
import { mergeAllergens, normalizeAllergens } from "@/lib/recipes/allergens";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { personNames } from "@/lib/haccp/prenoms";
import { motifSaisi } from "@/lib/format/motif";

/** Durées mémorisées sur un produit (mêmes bornes que la base). */
const OPENED_MAX_DAYS = 60,
  THAWED_MAX_DAYS = 30;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
const optUuid = z
  .string()
  .optional()
  .nullable()
  .transform((v) => v || null)
  .refine((v) => v === null || isUuid(v), "Identifiant invalide");
const optDays = (max: number) =>
  z
    .union([z.string(), z.number()])
    .optional()
    .nullable()
    .transform((v) => (v === undefined || v === null || v === "" ? null : Number(String(v).trim())))
    .refine(
      (v) => v === null || (Number.isInteger(v) && v >= 0 && v <= max),
      `Durée de conservation : nombre entier de jours entre 0 et ${max}`,
    );

/* ──────────────── Sources : fiches et produits ──────────────── */

type SourceRecipe = CompositionRecipe & {
  course: string;
  shelfLifeDays: number | null;
  storageNote: string | null;
  archived: boolean;
  contains: string[];
  traces: string[];
};

/** Fiches (avec allergènes calculés récursivement) et produits de l'organisation. Ne vérifie aucun droit : l'appelant le fait. */
async function labelSourcesUnchecked(ctx: AccessContext, dbx: DB) {
  const I = schema.purchaseItems;
  // Fiches gardées tant qu'aucune n'a changé, comme les autres pages (C10-066).
  const [graph, items] = await allFor(dbx, [
    () => loadRecipeGraphUnchecked(ctx, dbx),
    () =>
      dbx
        .select({
          id: I.id,
          name: I.name,
          unit: I.unit,
          allergens: I.allergens,
          traces: I.allergenTraces,
          verifiedAt: I.allergensVerifiedAt,
          openedShelfLifeDays: I.openedShelfLifeDays,
          thawedShelfLifeDays: I.thawedShelfLifeDays,
          archivedAt: I.archivedAt,
        })
        .from(I)
        .where(eq(I.organizationId, ctx.organizationId)),
  ]);
  const itemMap = new Map(items.map((i) => [i.id, i]));
  const raw = new Map(graph.map(({ recipe: r, lines }) => [r.id, { ...r, traces: r.allergenTraces, lines }]));
  const memo = new Map<string, { contains: string[]; traces: string[] }>();
  const allergensOf = (rid: string, seen: Set<string> = new Set()): { contains: string[]; traces: string[] } => {
    const m = memo.get(rid);
    if (m) return m;
    const r = raw.get(rid);
    if (!r || seen.has(rid)) return { contains: [], traces: [] };
    const next = new Set(seen).add(rid);
    const merged = mergeAllergens([
      { contains: r.allergens, traces: r.traces },
      ...r.lines.map((l) =>
        l.itemId
          ? { contains: itemMap.get(l.itemId)?.allergens ?? [], traces: itemMap.get(l.itemId)?.traces ?? [] }
          : l.subRecipeId
            ? allergensOf(l.subRecipeId, next)
            : { contains: [], traces: [] },
      ),
    ]);
    memo.set(rid, merged);
    return merged;
  };
  const sourceRecipes = new Map<string, SourceRecipe>(
    [...raw.values()].map((r) => {
      const a = allergensOf(r.id);
      return [
        r.id,
        {
          id: r.id,
          name: r.name,
          course: r.course,
          allergens: r.allergens,
          lines: r.lines,
          shelfLifeDays: r.shelfLifeDays,
          storageNote: r.storageNote,
          archived: !!r.archivedAt,
          contains: a.contains,
          traces: a.traces,
        },
      ];
    }),
  );
  const compItems = new Map<string, CompositionItem>(
    items.map((i) => [i.id, { name: i.name, allergens: i.allergens, verified: !!i.verifiedAt }]),
  );
  return { recipes: sourceRecipes, items: itemMap, compItems };
}

/** Choix proposés à l'impression : fiches actives et produits actifs, avec leurs durées enregistrées et leurs allergènes. */
export async function labelChoices(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.record");
  const src = await labelSourcesUnchecked(ctx, dbx);
  const recipes = [...src.recipes.values()]
    .filter((r) => !r.archived)
    .map((r) => ({
      id: r.id,
      name: r.name,
      course: r.course,
      shelfLifeDays: r.shelfLifeDays,
      storageNote: r.storageNote,
      allergens: r.contains,
      traces: r.traces,
      lineCount: r.lines.length,
      toCheck: allergensToCheck(buildComposition(r.id, src.recipes, src.compItems)),
    }))
    .sort((a, b) => compareNoms(a.name, b.name));
  const items = [...src.items.values()]
    .filter((i) => !i.archivedAt)
    .map((i) => ({
      id: i.id,
      name: i.name,
      openedShelfLifeDays: i.openedShelfLifeDays,
      thawedShelfLifeDays: i.thawedShelfLifeDays,
      allergens: i.allergens,
      traces: i.traces,
      toCheck: !i.verifiedAt,
    }))
    .sort((a, b) => compareNoms(a.name, b.name));
  return { recipes, items };
}

/** Préparations sans fiche gardées dans la liste : celles des six derniers mois. */
const FREE_MONTHS_DAYS = 183,
  FREE_MAX = 60;
/**
 * Préparations déjà étiquetées sans fiche technique, avec la durée et les allergènes de la dernière étiquette : on les
 * retouche au lieu de les retaper chaque jour (C01-181). Une préparation qui a maintenant sa fiche n'est plus proposée.
 */
export async function freePreparations(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.record");
  await requireEstablishment(ctx, establishmentId, dbx);
  const K = schema.kitchenLabels,
    R = schema.recipes;
  const key = sql<string>`lower(${K.productLabel})`;
  const rows = await dbx
    .selectDistinctOn([key], {
      name: K.productLabel,
      days: K.shelfLifeDays,
      allergens: K.allergens,
      last: K.producedAt,
    })
    .from(K)
    .where(
      and(
        eq(K.organizationId, ctx.organizationId),
        eq(K.establishmentId, establishmentId),
        eq(K.kind, "production"),
        isNull(K.recipeId),
        isNull(K.cancelledAt),
        gte(K.producedAt, new Date(now.getTime() - FREE_MONTHS_DAYS * 86_400_000)),
      ),
    )
    .orderBy(key, desc(K.producedAt));
  if (!rows.length) return [];
  const named = await dbx
    .select({ name: R.name })
    .from(R)
    .where(and(eq(R.organizationId, ctx.organizationId), isNull(R.archivedAt)));
  const known = new Set(named.map((r) => r.name.trim().toLowerCase()));
  return rows
    .filter((r) => !known.has(r.name.trim().toLowerCase()))
    .sort((a, b) => b.last.getTime() - a.last.getTime())
    .slice(0, FREE_MAX)
    .map(({ name, days, allergens }) => ({ name, days, allergens }));
}

/**
 * Préparateurs proposés sur l'écran d'impression : salariés actifs de l'établissement, ceux qui travaillent aujourd'hui
 * (planning de cet établissement) en premier. Prénom + initiale du nom seulement (lisible sur l'étiquette, rien de plus n'est exposé).
 */
export async function labelPreparers(ctx: AccessContext, establishmentId: string, day: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.record");
  await requireEstablishment(ctx, establishmentId, dbx);
  const E = schema.employees;
  const rows = await dbx
    .select({
      id: E.id,
      firstName: E.firstName,
      lastName: E.lastName,
      team: E.team,
      today: sql<boolean>`EXISTS (SELECT 1 FROM shifts s WHERE s.employee_id = "employees"."id" AND s.establishment_id = ${establishmentId} AND s.date = ${day}::date AND s.organization_id = ${ctx.organizationId})`,
    })
    .from(E)
    .where(
      and(
        eq(E.organizationId, ctx.organizationId),
        // Prêté par un autre restaurant et au planning ici ce jour-là : il prépare aussi (C01-157).
        or(
          eq(E.establishmentId, establishmentId),
          sql`EXISTS (SELECT 1 FROM shifts s WHERE s.employee_id = "employees"."id" AND s.establishment_id = ${establishmentId} AND s.date = ${day}::date AND s.organization_id = ${ctx.organizationId})`,
        ),
        isNull(E.archivedAt),
      ),
    )
    .orderBy(asc(E.firstName), asc(E.lastName));
  const names = personNames(rows.map((r) => ({ id: r.id, first: r.firstName, last: r.lastName })));
  return rows
    .map((r) => ({ id: r.id, name: names.get(r.id)!.slice(0, 80), team: r.team, today: !!r.today }))
    .sort((a, b) => Number(b.today) - Number(a.today) || compareNoms(a.name, b.name));
}

/* ──────────────── Impression ──────────────── */

export const printLabelSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  kind: z.enum(KITCHEN_LABEL_KINDS.map((k) => k.code) as [KitchenLabelKind, ...KitchenLabelKind[]], {
    message: "Type d'étiquette invalide",
  }),
  recipeId: optUuid,
  itemId: optUuid,
  productLabel: optText(160),
  /** Jour de fabrication / d'ouverture / du service (AAAA-MM-JJ) ; vide = aujourd'hui. 7 jours en arrière au plus. */
  day: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isCalendarDay(v), "Date incomplète : choisissez le jour, le mois et l'année."),
  days: optDays(MAX_LABEL_DAYS),
  originalDlc: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine(
      (v) => v === null || isCalendarDay(v),
      "Date d'origine incomplète : choisissez le jour, le mois et l'année.",
    )
    .refine((v) => v === null || !dlcTropLoin(v), DLC_TROP_LOIN),
  /** Nature de la date d'origine (v0.399) : DLC (par défaut) ou DDM. */
  originalDateKind: z
    .string()
    .optional()
    .nullable()
    .transform((v) => (v === "ddm" ? ("ddm" as const) : v === "dlc" ? ("dlc" as const) : null))
    .refine((v) => v === null || v === "dlc" || v === "ddm", "Date d'origine : DLC ou DDM"),
  supplierLot: optLot,
  quantity: optText(40),
  service: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || v === "midi" || v === "soir", "Service : midi ou soir"),
  format: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || "62x100")
    .refine((v): v is LabelFormat => LABEL_FORMATS.some((f) => f.code === v), "Format d'étiquette invalide"),
  copies: z
    .union([z.string(), z.number()])
    .optional()
    .nullable()
    .transform((v) => (v === undefined || v === null || v === "" ? 1 : Number(v)))
    .refine((v) => Number.isInteger(v) && v >= 1 && v <= 50, "Nombre d'étiquettes : 1 à 50"),
  /** Mémoriser la durée saisie sur la fiche ou le produit (responsable HACCP). */
  remember: z.boolean().optional().default(false),
  /** Préparateur imprimé (prénom et initiale) ; vide = la personne connectée. */
  preparedBy: optText(80),
  /** Préparation sans fiche technique : allergènes cochés par l'équipe, ou « Aucun des 14 » (C01-181). */
  allergens: z.array(z.string().max(40)).max(20).optional().default([]),
  noAllergen: z.boolean().optional().default(false),
});
export type PrintLabelInput = z.input<typeof printLabelSchema>;

type LabelSources = Awaited<ReturnType<typeof labelSourcesUnchecked>>;
type LabelRecipe = NonNullable<ReturnType<LabelSources["recipes"]["get"]>>;
type LabelItem = NonNullable<ReturnType<LabelSources["items"]["get"]>>;

/** Ce que l'étiquette dit du produit : nom, durée connue, allergènes, composition. Refuse ce qui manque. */
function labelContent(
  data: z.output<typeof printLabelSchema>,
  recipe: LabelRecipe | null | undefined,
  item: LabelItem | null | undefined,
  src: LabelSources,
) {
  let productLabel: string,
    savedDays: number | null = null,
    storageNote: string | null = null;
  let contains: string[] = [],
    traces: string[] = [],
    ingredients: ReturnType<typeof buildComposition> = [];
  if (data.kind === "production") {
    if (recipe) {
      productLabel = recipe.name;
      savedDays = recipe.shelfLifeDays;
      storageNote = recipe.storageNote;
      contains = recipe.contains;
      traces = recipe.traces;
      ingredients = buildComposition(recipe.id, src.recipes, src.compItems);
    } else {
      // Sans fiche technique (offre HACCP seule, préparation du jour) : l'équipe écrit le nom et déclare les allergènes.
      // Rien n'est supposé : ni liste ni « Aucun », pas d'étiquette. Composition inconnue, l'étiquette dit « à vérifier ».
      if (!data.productLabel) throw new HaccpError("Choisissez la préparation ou saisissez son nom.");
      productLabel = data.productLabel;
      contains = normalizeAllergens(data.allergens);
      if (!contains.length && !data.noAllergen)
        throw new HaccpError("Cochez les allergènes de la préparation, ou « Aucun des 14 ».");
      if (contains.length && data.noAllergen)
        throw new HaccpError("Allergènes cochés et « Aucun des 14 » : gardez l'un ou l'autre.");
    }
  } else if (data.kind === "ouverture") {
    if (!item && !data.productLabel) throw new HaccpError("Choisissez le produit entamé ou saisissez son nom.");
    productLabel = item?.name ?? data.productLabel!;
    savedDays = item?.openedShelfLifeDays ?? null;
    contains = [...(item?.allergens ?? [])];
    traces = (item?.traces ?? []).filter((t) => !contains.includes(t));
  } else if (data.kind === "decongelation") {
    if (!item && !data.productLabel)
      throw new HaccpError("Choisissez le produit mis à décongeler ou saisissez son nom.");
    productLabel = item?.name ?? data.productLabel!;
    savedDays = item?.thawedShelfLifeDays ?? null;
    storageNote = THAW_STORAGE;
    contains = [...(item?.allergens ?? [])];
    traces = (item?.traces ?? []).filter((t) => !contains.includes(t));
  } else {
    if (!recipe && !data.productLabel) throw new HaccpError("Choisissez le plat ou saisissez son nom.");
    productLabel = recipe?.name ?? data.productLabel!;
    contains = recipe?.contains ?? [];
    traces = recipe?.traces ?? [];
  }
  return { productLabel, savedDays, storageNote, contains, traces, ingredients };
}

/** Phrase du refus quand personne n'a décidé la durée de conservation. */
function unknownDuration(kind: z.output<typeof printLabelSchema>["kind"], productLabel: string) {
  if (kind === "production")
    return `Durée de conservation de « ${productLabel} » inconnue : indiquez le nombre de jours (J+n) décidé par l'équipe.`;
  const apres = kind === "decongelation" ? "décongélation" : "ouverture";
  return `Durée de conservation après ${apres} de « ${productLabel} » inconnue : indiquez le nombre de jours.`;
}

/** Durée à mémoriser sur la fiche ou le produit : seulement si elle est nouvelle, et par le responsable HACCP. */
function mustRemember(
  ctx: AccessContext,
  data: z.output<typeof printLabelSchema>,
  known: boolean,
  savedDays: number | null,
) {
  const remember =
    data.remember && known && data.days !== null && data.kind !== "temoin" && data.days !== savedDays && data.days > 0;
  if (!remember) return false;
  assertPermission(ctx, "haccp.manage");
  // Au-delà, la base refusait et l'écran disait « Erreur technique » (C01-148).
  const maxSaved =
    data.kind === "production" ? MAX_LABEL_DAYS : data.kind === "decongelation" ? THAWED_MAX_DAYS : OPENED_MAX_DAYS;
  if (data.days! > maxSaved)
    throw new HaccpError(
      `Durée mémorisée : ${maxSaved} jours au plus. Décochez « Mémoriser » pour imprimer quand même cette étiquette.`,
    );
  return true;
}

/** Imprime une étiquette : n° de lot attribué, étiquette de traçabilité créée (production, entame), audit. */
export async function printKitchenLabel(
  ctx: AccessContext,
  input: PrintLabelInput,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.record");
  const data = printLabelSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  const today = parisDay(now);
  const day = data.day ?? today;
  if (day > today) throw new HaccpError("La date ne peut pas être dans le futur.");
  if (day < new Date(Date.parse(`${today}T12:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10))
    throw new HaccpError("Date trop ancienne : 7 jours en arrière au plus.");
  const producedAt = day === today ? now : new Date(`${day}T12:00:00Z`);
  const src = await labelSourcesUnchecked(ctx, dbx);

  const recipe = data.recipeId ? src.recipes.get(data.recipeId) : null;
  const item = data.itemId ? src.items.get(data.itemId) : null;
  if (data.recipeId && !recipe) throw new HaccpError("Fiche technique introuvable.", { code: "introuvable" });
  if (data.itemId && !item) throw new HaccpError("Produit introuvable.", { code: "introuvable" });
  const { productLabel, savedDays, storageNote, contains, traces, ingredients } = labelContent(data, recipe, item, src);
  const days = data.days ?? savedDays;
  const withOrigin = data.kind === "ouverture" || data.kind === "decongelation";
  const originalDateKind = withOrigin && data.originalDlc ? (data.originalDateKind ?? "dlc") : null;
  const dlc = labelDlc({
    kind: data.kind,
    day,
    days,
    originalDlc: withOrigin ? data.originalDlc : null,
    originalDateKind,
  });
  if (!dlc) throw new HaccpError(unknownDuration(data.kind, productLabel));
  // DLC d'origine dépassée : produit interdit. DDM dépassée : encore consommable, l'étiquette reste possible.
  if (withOrigin && data.originalDlc && data.originalDlc < day && originalDateKind !== "ddm")
    throw new HaccpError("La DLC d'origine est dépassée : le produit ne doit pas être utilisé.");
  if (data.kind === "temoin" && data.days !== null && data.days !== 5)
    throw new HaccpError("Plat témoin : conservation fixe de 5 jours.");
  const remember = mustRemember(ctx, data, !!(recipe || item), savedDays);

  return dbx.transaction(async (tx) => {
    // Séquence du jour par établissement : verrou court pour que deux impressions simultanées n'aient pas le même lot.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`kitchen_label:${data.establishmentId}:${day}`}))`);
    const prefix = lotPrefix(day);
    const [{ n }] = (
      await tx.execute(sql`SELECT COALESCE(MAX(substring(lot_number FROM ${prefix.length + 1}::int)::int), 0)::int AS n FROM kitchen_labels
      WHERE establishment_id = ${data.establishmentId} AND lot_number LIKE ${`${prefix}%`} AND substring(lot_number FROM ${prefix.length + 1}::int) ~ '^[0-9]+$'`)
    ).rows as { n: number }[] as [{ n: number }];
    const lotNumber = formatLotNumber(day, Number(n) + 1);
    let traceLabelId: string | null = null;
    if (data.kind !== "temoin") {
      const [t] = await tx
        .insert(schema.traceLabels)
        .values({
          organizationId: ctx.organizationId,
          establishmentId: data.establishmentId,
          takenAt: producedAt,
          itemId: item?.id ?? null,
          productLabel,
          dlc: dlc.dlc,
          usage: data.kind,
          lotNumber,
          allergens: contains,
          productionName: data.kind === "production" ? productLabel : null,
          supplierName: null,
          comment: `Étiquette cuisine imprimée${data.supplierLot ? ` · lot fournisseur ${data.supplierLot}` : ""}`,
          recordedBy: ctx.userId,
        })
        .returning({ id: schema.traceLabels.id });
      traceLabelId = t!.id;
    }
    const [row] = await tx
      .insert(schema.kitchenLabels)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: data.establishmentId,
        kind: data.kind,
        recipeId: recipe?.id ?? null,
        itemId: item?.id ?? null,
        productLabel,
        lotNumber,
        supplierLot: data.supplierLot,
        producedAt,
        dlc: dlc.dlc,
        originalDlc: withOrigin ? data.originalDlc : null,
        originalDateKind,
        shelfLifeDays: dlc.days,
        service: data.service,
        quantity: data.quantity,
        allergens: contains,
        allergenTraces: traces,
        ingredients,
        storageNote: data.kind === "temoin" ? null : storageNote,
        format: data.format,
        copies: data.copies,
        traceLabelId,
        printedBy: ctx.userId,
        preparedBy: data.preparedBy,
      })
      .returning({ id: schema.kitchenLabels.id });
    if (remember) {
      if (data.kind === "production")
        await tx
          .update(schema.recipes)
          .set({ shelfLifeDays: data.days })
          .where(and(eq(schema.recipes.id, recipe!.id), eq(schema.recipes.organizationId, ctx.organizationId)));
      else if (item)
        await tx
          .update(schema.purchaseItems)
          .set(data.kind === "decongelation" ? { thawedShelfLifeDays: data.days } : { openedShelfLifeDays: data.days })
          .where(
            and(eq(schema.purchaseItems.id, item.id), eq(schema.purchaseItems.organizationId, ctx.organizationId)),
          );
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "kitchen_label.print",
      entityType: "kitchen_label",
      entityId: row!.id,
      after: {
        kind: data.kind,
        productLabel,
        lotNumber,
        dlc: dlc.dlc,
        days: dlc.days,
        capped: dlc.capped,
        originalDateKind,
        copies: data.copies,
        format: data.format,
        remembered: remember,
        // Durée mémorisée jusque-là, remplacée par celle de cette étiquette (C01-217).
        ...(remember ? { previousDays: savedDays } : {}),
        free: data.kind === "production" && !recipe,
        preparedBy: data.preparedBy,
      },
    });
    return {
      id: row!.id,
      kind: data.kind,
      lotNumber,
      dlc: dlc.dlc,
      capped: dlc.capped,
      /** Étiquette saisie après coup, date limite déjà passée (C01-150). */
      passed: data.kind !== "temoin" && dlc.dlc < today,
      copies: data.copies,
      format: data.format as LabelFormat,
    };
  });
}

/* ──────────────── Historique, réimpression, annulation ──────────────── */

const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export async function listKitchenLabels(
  ctx: AccessContext,
  establishmentId: string,
  opts: { search?: string | null; days?: number; limit?: number; kind?: KitchenLabelKind } = {},
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const K = schema.kitchenLabels;
  const q = opts.search?.trim().slice(0, 60) || null;
  return dbx
    .select({
      id: K.id,
      kind: K.kind,
      productLabel: K.productLabel,
      lotNumber: K.lotNumber,
      supplierLot: K.supplierLot,
      traceLabelId: K.traceLabelId,
      producedAt: K.producedAt,
      dlc: K.dlc,
      shelfLifeDays: K.shelfLifeDays,
      service: K.service,
      quantity: K.quantity,
      allergens: K.allergens,
      format: K.format,
      copies: K.copies,
      originalDlc: K.originalDlc,
      originalDateKind: K.originalDateKind,
      cancelledAt: K.cancelledAt,
      cancelReason: K.cancelReason,
      by: sql<string>`COALESCE(${K.preparedBy}, ${schema.users.displayName})`,
    })
    .from(K)
    .innerJoin(schema.users, eq(schema.users.id, K.printedBy))
    .where(
      and(
        eq(K.organizationId, ctx.organizationId),
        eq(K.establishmentId, establishmentId),
        opts.kind ? eq(K.kind, opts.kind) : undefined,
        gte(K.producedAt, new Date(now.getTime() - (opts.days ?? (q ? 3 * 365 : 30)) * 86_400_000)),
        q
          ? or(
              contient(K.productLabel, like(q)),
              contientMots([K.productLabel], q),
              lotContient(K.lotNumber, q),
              lotContient(K.supplierLot, q),
            )
          : undefined,
      ),
    )
    .orderBy(desc(K.producedAt), desc(K.lotNumber))
    .limit(opts.limit ?? 5000);
}

/** Données d'impression d'étiquettes déjà enregistrées (réimpression possible ; une étiquette annulée n'est plus imprimable). */
export async function labelsForPrint(
  ctx: AccessContext,
  ids: string[],
  opts: { copies?: number | null; baseUrl?: string | null } = {},
  dbx: DB = defaultDb,
): Promise<{ labels: LabelPrint[]; format: string }> {
  assertPermission(ctx, "haccp.view");
  return labelsForPrintUnchecked(ctx.organizationId, ids, opts, dbx, async (estId) => {
    await requireEstablishment(ctx, estId, dbx);
  });
}

/**
 * Impression directe Brother (Smooth Print) : l'application Brother télécharge le PDF elle-même, sans la session du
 * navigateur. Le lien porte un jeton signé et court (src/lib/haccp/print-link.ts) qui fixe l'organisation et les étiquettes :
 * aucun droit n'est vérifié ici, c'est la signature qui en tient lieu.
 */
export async function labelsForSignedPrint(
  organizationId: string,
  ids: string[],
  opts: { copies?: number | null; baseUrl?: string | null } = {},
  dbx: DB = defaultDb,
) {
  return labelsForPrintUnchecked(organizationId, ids, opts, dbx, async () => {});
}

async function labelsForPrintUnchecked(
  organizationId: string,
  ids: string[],
  opts: { copies?: number | null; baseUrl?: string | null },
  dbx: DB,
  checkEstablishment: (id: string) => Promise<void>,
): Promise<{ labels: LabelPrint[]; format: string }> {
  const valid = [...new Set(ids.filter(isUuid))].slice(0, 100);
  if (!valid.length) throw new HaccpError("Étiquette introuvable.", { code: "introuvable" });
  const K = schema.kitchenLabels;
  const rows = await dbx
    .select({
      k: K,
      est: schema.establishments.name,
      by: sql<string>`COALESCE(${K.preparedBy}, ${schema.users.displayName})`,
    })
    .from(K)
    .innerJoin(schema.establishments, eq(schema.establishments.id, K.establishmentId))
    .innerJoin(schema.users, eq(schema.users.id, K.printedBy))
    .where(and(eq(K.organizationId, organizationId), inArray(K.id, valid), isNull(K.cancelledAt)));
  if (!rows.length) throw new HaccpError("Étiquette introuvable ou annulée.", { code: "introuvable" });
  for (const r of rows) await checkEstablishment(r.k.establishmentId);
  const order = new Map(valid.map((id, i) => [id, i]));
  rows.sort((a, b) => order.get(a.k.id)! - order.get(b.k.id)!);
  const base = opts.baseUrl?.replace(/\/$/, "") ?? null;
  return {
    format: rows[0]!.k.format,
    labels: rows.map(({ k, est, by }) => ({
      kind: k.kind,
      productLabel: k.productLabel,
      lotNumber: k.lotNumber,
      supplierLot: k.supplierLot,
      producedAt: fmtLabelTime(k.producedAt),
      dlc: k.dlc,
      service: k.service === "midi" ? "midi" : k.service === "soir" ? "soir" : null,
      quantity: k.quantity,
      allergens: k.allergens,
      allergenTraces: k.allergenTraces,
      originalDlc: k.originalDlc,
      originalDateKind: k.originalDateKind,
      ingredients: k.ingredients,
      storageNote: k.storageNote,
      establishment: est,
      printedBy: by,
      copies: opts.copies ?? k.copies,
      qrUrl: base ? `${base}/haccp/tracabilite/lot?q=${encodeURIComponent(k.lotNumber)}` : null,
    })),
  };
}

export async function cancelKitchenLabel(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const why = motifSaisi(reason);
  if (why.length < 3) throw new HaccpError("Indiquez le motif de l'annulation.");
  if (!isUuid(id)) throw new HaccpError("Étiquette introuvable.", { code: "introuvable" });
  const K = schema.kitchenLabels;
  const [row] = await dbx
    .select()
    .from(K)
    .where(and(eq(K.id, id), eq(K.organizationId, ctx.organizationId)));
  if (!row) throw new HaccpError("Étiquette introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, row.establishmentId, dbx);
  if (row.cancelledAt) throw new HaccpError("Étiquette déjà annulée.");
  await dbx.transaction(async (tx) => {
    const now = new Date();
    const [done] = await tx
      .update(K)
      .set({ cancelledAt: now, cancelledBy: ctx.userId, cancelReason: why.slice(0, 300) })
      .where(and(eq(K.id, id), isNull(K.cancelledAt)))
      .returning({ id: K.id });
    if (!done) throw new HaccpError("Étiquette déjà annulée.");
    if (row.traceLabelId) {
      await tx
        .update(schema.traceLabels)
        .set({
          cancelledAt: now,
          cancelledBy: ctx.userId,
          cancelReason: `Étiquette cuisine annulée : ${why}`.slice(0, 300),
        })
        .where(and(eq(schema.traceLabels.id, row.traceLabelId), isNull(schema.traceLabels.cancelledAt)));
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "kitchen_label.cancel",
      entityType: "kitchen_label",
      entityId: id,
      after: { reason: why, lotNumber: row.lotNumber },
    });
  });
}

/* ──────────────── Durées de conservation ──────────────── */

export async function shelfLifeSettings(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  const src = await labelSourcesUnchecked(ctx, dbx);
  return {
    recipes: [...src.recipes.values()]
      .filter((r) => !r.archived)
      .map((r) => ({
        id: r.id,
        name: r.name,
        course: r.course,
        shelfLifeDays: r.shelfLifeDays,
        storageNote: r.storageNote,
      }))
      .sort((a, b) => compareNoms(a.name, b.name)),
    items: [...src.items.values()]
      .filter((i) => !i.archivedAt)
      .map((i) => ({
        id: i.id,
        name: i.name,
        unit: i.unit,
        openedShelfLifeDays: i.openedShelfLifeDays,
        thawedShelfLifeDays: i.thawedShelfLifeDays,
      }))
      .sort((a, b) => compareNoms(a.name, b.name)),
  };
}

const shelfLifeSchema = z.object({
  /** recipe : après fabrication ; item : après ouverture ; thaw : après mise en décongélation (v0.399). */
  target: z.enum(["recipe", "item", "thaw"]),
  id: z.string().uuid("Identifiant invalide"),
  days: optDays(MAX_LABEL_DAYS),
  storageNote: optText(120),
});

/**
 * Durée de conservation d'une fiche (après fabrication) ou d'un produit (après ouverture), décidée par l'équipe.
 * `vu` : ce que la ligne affichait (C07-087). Une case non touchée garde la valeur enregistrée entre-temps ; la même case
 * changée des deux côtés est refusée une fois, avec la valeur de l'autre : une DLC trop longue ne revient pas sans un mot.
 */
export async function saveShelfLife(
  ctx: AccessContext,
  input: z.input<typeof shelfLifeSchema>,
  dbx: DB = defaultDb,
  vu: { days: string; storageNote: string } | null = null,
) {
  assertPermission(ctx, "haccp.manage");
  const d = shelfLifeSchema.parse(input);
  if (d.days === 0)
    throw new HaccpError("Durée de conservation : 1 jour au moins (laissez vide pour la saisir à l'impression).");
  if (d.target === "item" && d.days !== null && d.days > OPENED_MAX_DAYS)
    throw new HaccpError(`Après ouverture : ${OPENED_MAX_DAYS} jours au plus.`);
  if (d.target === "thaw" && d.days !== null && d.days > THAWED_MAX_DAYS)
    throw new HaccpError(`Après décongélation : ${THAWED_MAX_DAYS} jours au plus.`);
  const lu = vu && shelfLifeSchema.safeParse({ ...input, ...vu }).data;
  const R = schema.recipes,
    I = schema.purchaseItems;
  return dbx.transaction(async (tx) => {
    const [cur] =
      d.target === "recipe"
        ? await tx
            .select({ days: R.shelfLifeDays, storageNote: R.storageNote })
            .from(R)
            .where(and(eq(R.id, d.id), eq(R.organizationId, ctx.organizationId)))
            .for("update")
        : await tx
            .select({
              days: d.target === "thaw" ? I.thawedShelfLifeDays : I.openedShelfLifeDays,
              storageNote: sql<string | null>`null`,
            })
            .from(I)
            .where(and(eq(I.id, d.id), eq(I.organizationId, ctx.organizationId)))
            .for("update");
    if (!cur)
      throw new HaccpError(d.target === "recipe" ? "Fiche technique introuvable." : "Produit introuvable.", {
        code: "introuvable",
      });
    const next = { days: d.days, storageNote: d.target === "recipe" ? d.storageNote : null };
    if (lu) {
      const garder = <T>(mien: T, affiche: T, actuel: T, dire: (v: T) => string): T => {
        if (mien === affiche) return actuel;
        if (actuel !== affiche && actuel !== mien)
          throw new HaccpError(
            `Une autre personne vient de mettre ${dire(actuel)}. Rien n'est enregistré : appuyez de nouveau sur OK pour garder votre valeur.`,
          );
        return mien;
      };
      next.days = garder(d.days, lu.days, cur.days, (v) => (v === null ? "cette durée à vide" : `J+${v}`));
      if (d.target === "recipe")
        next.storageNote = garder(d.storageNote, lu.storageNote, cur.storageNote, (v) =>
          v === null ? "cette consigne à vide" : `la consigne « ${v} »`,
        );
    }
    if (next.days === cur.days && next.storageNote === cur.storageNote) return;
    if (d.target === "recipe")
      await tx
        .update(R)
        .set({ shelfLifeDays: next.days, storageNote: next.storageNote })
        .where(and(eq(R.id, d.id), eq(R.organizationId, ctx.organizationId)));
    else
      await tx
        .update(I)
        .set(d.target === "thaw" ? { thawedShelfLifeDays: next.days } : { openedShelfLifeDays: next.days })
        .where(and(eq(I.id, d.id), eq(I.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "kitchen_label.shelf_life",
      entityType: d.target === "recipe" ? "recipe" : "purchase_item",
      entityId: d.id,
      before: cur,
      after: next,
    });
  });
}
