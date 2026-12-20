/**
 * Menus prédéfinis (v0.113) : formules de la carte, menus de groupe et d'événement datés, proposés automatiquement
 * aux demandes de groupe et repris ligne à ligne dans le devis ; coût matière estimé depuis les fiches techniques liées.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { D, Money } from "@/lib/finance";
import { MENU_CATEGORIES, OCCASIONS, availability, matchMenus, perPersonTtc } from "@/lib/set-menus/rules";
import {
  MAX_CHOICES,
  MAX_COURSES,
  courseRecipeIds,
  coursesOf,
  formulaCost,
  type FormulaCost,
} from "@/lib/set-menus/costing";
import { writeAudit } from "@/lib/services/core/audit";
import { getLead } from "@/lib/services/marketing/commercial";
import { listRecipes } from "@/lib/services/purchasing/recipes";
import { computeTheoreticalUnchecked } from "@/lib/services/purchasing/sales-recipes";
import { requireEstablishment, resolveEstablishmentScope } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";

export class SetMenuError extends DomainError {}
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide")
  .refine(isCalendarDay, "Date invalide");
const optDate = isoDate
  .optional()
  .nullable()
  .or(z.literal(""))
  .transform((v) => v || null);
const optInt = z
  .union([
    z.coerce.number().int("Nombre entier").min(1, "Nombre de personnes invalide").max(5000),
    z.literal(""),
    z.null(),
    z.undefined(),
  ])
  .transform((v) => (v === "" || v == null ? null : Number(v)));
const price = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s  €]/g, "").replace(",", "."))
  .refine((v) => /^\d{1,7}(\.\d{1,2})?$/.test(v), "Prix TTC par personne invalide (ex. 45,00)");

export const setMenuSchema = z
  .object({
    establishmentId: z.string().uuid("Établissement obligatoire"),
    name: z.string().trim().min(2, "Nom du menu obligatoire").max(120),
    category: z.enum(MENU_CATEGORIES.map((c) => c.code) as [string, ...string[]], { message: "Catégorie invalide" }),
    occasion: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || OCCASIONS.some((o) => o.code === v), "Occasion invalide"),
    description: z
      .string()
      .trim()
      .max(2000)
      .optional()
      .nullable()
      .transform((v) => v || null),
    lines: z
      .array(
        z.object({
          label: z.string().trim().min(1, "Désignation obligatoire").max(160),
          description: z
            .string()
            .trim()
            .max(500)
            .optional()
            .nullable()
            .transform((v) => v || null),
          unitPriceTtc: price,
          vatRate: z.enum(["0", "5.5", "10", "20"], { message: "Taux de TVA invalide" }),
        }),
      )
      .min(1, "Ajoutez au moins une ligne (le menu et son prix par personne)")
      .max(10),
    minGuests: optInt,
    maxGuests: optInt,
    availableFrom: optDate,
    availableTo: optDate,
    recipeIds: z.array(z.string().uuid()).max(20).default([]),
    /** Formule à choix (v0.171) : étapes, plats au choix, supplément TTC. */
    courses: z
      .array(
        z.object({
          label: z.string().trim().min(1, "Nom de l'étape obligatoire (ex. Entrée)").max(60),
          choices: z
            .array(
              z.object({
                recipeId: z.string().uuid("Fiche technique invalide"),
                supplementTtc: z.union([z.literal(""), z.null(), z.undefined(), price]).transform((v) => v || "0"),
              }),
            )
            .max(MAX_CHOICES, `Au plus ${MAX_CHOICES} plats au choix par étape`),
        }),
      )
      .max(MAX_COURSES, `Au plus ${MAX_COURSES} étapes`)
      .default([])
      .transform((cs) => cs.filter((c) => c.choices.length)),
    active: z.boolean().default(true),
  })
  .refine((v) => v.minGuests === null || v.maxGuests === null || v.minGuests <= v.maxGuests, {
    message: "Le minimum de convives dépasse le maximum",
  })
  .refine((v) => !v.availableFrom || !v.availableTo || v.availableFrom <= v.availableTo, {
    message: "La date de fin précède la date de début",
  })
  .refine((v) => v.category !== "evenement" || (!!v.availableFrom && !!v.availableTo), {
    message: "Un menu d'événement a des dates de début et de fin",
  });
export type SetMenuInput = z.input<typeof setMenuSchema>;
export type SetMenu = typeof schema.setMenus.$inferSelect;

async function load(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new SetMenuError("Menu introuvable.", { code: "introuvable" });
  const [m] = await dbx
    .select()
    .from(schema.setMenus)
    .where(and(eq(schema.setMenus.id, id), eq(schema.setMenus.organizationId, ctx.organizationId)));
  if (!m) throw new SetMenuError("Menu introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, m.establishmentId, dbx).catch(() => {
    throw new SetMenuError("Menu introuvable.", { code: "introuvable" });
  });
  return m;
}

async function checkRecipes(ctx: AccessContext, ids: string[], dbx: DB) {
  if (!ids.length) return;
  const found = await dbx
    .select({ id: schema.recipes.id })
    .from(schema.recipes)
    .where(and(eq(schema.recipes.organizationId, ctx.organizationId), inArray(schema.recipes.id, ids)));
  if (found.length !== new Set(ids).size)
    throw new SetMenuError("Fiche technique introuvable.", { code: "introuvable" });
}

export async function saveSetMenu(ctx: AccessContext, id: string | null, input: SetMenuInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "quotes.manage");
  const v = setMenuSchema.parse(input);
  await requireEstablishment(ctx, v.establishmentId, dbx);
  // Avec des étapes, les fiches liées sont celles des étapes (coût, liens) ; sans étapes, la liste simple d'avant la v0.171.
  const recipeIds = v.courses.length ? courseRecipeIds(v.courses) : [...new Set(v.recipeIds)];
  if (recipeIds.length > 60) throw new SetMenuError("Trop de plats liés à ce menu (60 au plus).");
  await checkRecipes(ctx, recipeIds, dbx);
  const values = { ...v, recipeIds, updatedAt: new Date() };
  const sm = schema.setMenus;
  let row: SetMenu;
  if (id) {
    const before = await load(ctx, id, dbx);
    [row] = (await dbx.update(sm).set(values).where(eq(sm.id, id)).returning()) as [SetMenu];
    await writeAudit(dbx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "set_menu.update",
      entityType: "set_menu",
      entityId: id,
      before: { name: before.name, lines: before.lines },
      after: { name: v.name, lines: v.lines },
    });
  } else {
    [row] = (await dbx
      .insert(sm)
      .values({ organizationId: ctx.organizationId, ...values, createdBy: ctx.userId })
      .returning()) as [SetMenu];
    await writeAudit(dbx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "set_menu.create",
      entityType: "set_menu",
      entityId: row.id,
      after: { name: v.name, category: v.category },
    });
  }
  return row;
}

export async function deleteSetMenu(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "quotes.manage");
  const m = await load(ctx, id, dbx);
  await dbx.delete(schema.setMenus).where(eq(schema.setMenus.id, id));
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "set_menu.delete",
    entityType: "set_menu",
    entityId: id,
    before: { name: m.name },
  });
}

/** Prix HT des lignes repas (TVA 5,5 ou 10 %) et taux appliqué aux suppléments (celui de la première ligne repas, 10 % sinon). */
function foodPrice(m: SetMenu) {
  const food = m.lines.filter((l) => l.vatRate === "10" || l.vatRate === "5.5");
  const priceHt = food
    .reduce(
      (s: Money, l) => s.add(Money.of(l.unitPriceTtc).div(new D(1).plus(new D(l.vatRate).div(100)))),
      Money.of("0"),
    )
    .round();
  return { priceHt, vatRate: food[0]?.vatRate ?? "10" };
}

/**
 * Coût matière par personne (fiches liées, une portion par étape), seulement pour qui voit les fiches.
 * Formule à choix (v0.171) : fourchette min / max, moyenne, marge et food cost des combinaisons extrêmes. `sold` pondère la moyenne.
 */
async function costs(ctx: AccessContext, menus: SetMenu[], dbx: DB, sold?: ReadonlyMap<string, D>) {
  const out = new Map<string, FormulaCost>();
  if (!hasPermission(ctx, "recipes.view") || !menus.some((m) => m.recipeIds.length || m.courses.length)) return out;
  const recipes = await listRecipes(ctx, { includeArchived: true }, dbx);
  const byId = new Map<string, Money | null>(recipes.map((r) => [r.recipe.id, r.cost.costPerPortion]));
  for (const m of menus) {
    const courses = coursesOf(m);
    if (!courses.length) continue;
    const { priceHt, vatRate } = foodPrice(m);
    out.set(m.id, formulaCost(courses, byId, priceHt, vatRate, sold));
  }
  return out;
}

/** Résumé affiché dans la liste : fourchette, food cost de la pire combinaison ; null = Donnée manquante. */
const costSummary = (f: FormulaCost | undefined) =>
  f
    ? {
        cost: f.costMax?.toFixed() ?? null,
        costMin: f.costMin?.toFixed() ?? null,
        costMax: f.costMax?.toFixed() ?? null,
        costAvg: f.costAvg?.toFixed() ?? null,
        foodCostPct: f.foodCostWorstPct,
        foodCostBestPct: f.foodCostBestPct,
        missing: f.missing.length,
        choices: f.courses.some((c) => c.choices.length > 1),
      }
    : null;

export async function listSetMenus(ctx: AccessContext, selection: string | "all", today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "quotes.view");
  const ids = await resolveEstablishmentScope(ctx, selection, dbx);
  if (!ids.length) return [];
  const sm = schema.setMenus;
  const rows = await dbx
    .select({ m: sm, establishment: schema.establishments.name })
    .from(sm)
    .innerJoin(schema.establishments, eq(schema.establishments.id, sm.establishmentId))
    .where(and(eq(sm.organizationId, ctx.organizationId), inArray(sm.establishmentId, ids)))
    .orderBy(asc(sm.category), asc(sm.availableFrom), asc(sm.name));
  const c = await costs(
    ctx,
    rows.map((r) => r.m),
    dbx,
  );
  return rows.map((r) => ({
    ...r.m,
    establishment: r.establishment,
    perPerson: perPersonTtc(r.m.lines).round().toFixed(),
    state: availability(r.m, today),
    cost: costSummary(c.get(r.m.id)),
  }));
}

/** Fenêtre des ventes qui pondèrent la moyenne d'une formule à choix. */
export const FORMULA_SALES_WINDOW_DAYS = 90;

/**
 * Détail du coût d'une formule (v0.171) : chaque étape, chaque plat au choix (coût, supplément, part des ventes des 90 derniers
 * jours), fourchette et marges. null si la personne ne voit pas les fiches ou si le menu n'a aucun plat lié.
 */
export async function setMenuCosting(ctx: AccessContext, id: string, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "quotes.view");
  const m = await load(ctx, id, dbx);
  if (!hasPermission(ctx, "recipes.view")) return null;
  const courses = coursesOf(m);
  if (!courses.length) return null;
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - FORMULA_SALES_WINDOW_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const sold = new Map<string, D>();
  try {
    const t = await computeTheoreticalUnchecked(ctx, [m.establishmentId], from, today, dbx);
    for (const x of t.theoretical.mapped) sold.set(x.recipeId, (sold.get(x.recipeId) ?? new D(0)).plus(x.portions));
  } catch (e) {
    console.error("[formules] ventes non lues", e);
  }
  const f = (await costs(ctx, [m], dbx, sold)).get(m.id) ?? null;
  const recipes = await dbx
    .select({ id: schema.recipes.id, name: schema.recipes.name })
    .from(schema.recipes)
    .where(
      and(eq(schema.recipes.organizationId, ctx.organizationId), inArray(schema.recipes.id, courseRecipeIds(courses))),
    );
  return f
    ? {
        costing: f,
        names: Object.fromEntries(recipes.map((r) => [r.id, r.name])) as Record<string, string>,
        window: { from, to: today },
      }
    : null;
}

export async function getSetMenu(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "quotes.view");
  return load(ctx, id, dbx);
}

const summary = (m: SetMenu) => ({
  id: m.id,
  name: m.name,
  category: m.category,
  occasion: m.occasion,
  perPerson: perPersonTtc(m.lines).round().toFixed(),
});

/**
 * Menus proposés pour une demande de groupe : date, convives et budget de la demande.
 * Le menu choisi (par le client en ligne ou par l'équipe) est renvoyé à part, même s'il ne correspond plus.
 */
export async function menusForLead(ctx: AccessContext, leadId: string, today: string, dbx: DB = defaultDb) {
  const { lead } = await getLead(ctx, leadId, today, dbx);
  const sm = schema.setMenus;
  const menus = await dbx
    .select()
    .from(sm)
    .where(
      and(eq(sm.organizationId, ctx.organizationId), eq(sm.establishmentId, lead.establishmentId), eq(sm.active, true)),
    );
  const [chosenRow] = lead.setMenuId
    ? await dbx
        .select()
        .from(sm)
        .where(and(eq(sm.id, lead.setMenuId), eq(sm.organizationId, ctx.organizationId)))
    : [];
  const chosen = chosenRow
    ? {
        ...summary(chosenRow),
        total: lead.guests ? perPersonTtc(chosenRow.lines).mul(String(lead.guests)).round().toFixed() : null,
      }
    : null;
  const proposals = matchMenus(
    menus.filter((m) => m.id !== chosenRow?.id),
    { eventDate: lead.eventDate, guests: lead.guests, budgetTtc: lead.budgetTtc },
    today,
  )
    .slice(0, 5)
    .map((x) => ({
      ...summary(x.menu),
      total: x.total?.round().toFixed() ?? null,
      withinBudget: x.withinBudget,
      reasons: x.reasons,
    }));
  return { chosen, proposals };
}

/** Retient (ou retire) un menu pour la demande : noté dans l'historique, repris par « Créer le devis ». */
export async function chooseLeadMenu(
  ctx: AccessContext,
  leadId: string,
  menuId: string | null,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "quotes.manage");
  const { lead } = await getLead(ctx, leadId, today, dbx);
  const m = menuId ? await load(ctx, menuId, dbx) : null;
  if (m && m.establishmentId !== lead.establishmentId)
    throw new SetMenuError("Ce menu appartient à un autre établissement.");
  await dbx.transaction(async (t) => {
    await t
      .update(schema.leads)
      .set({ setMenuId: m?.id ?? null, updatedAt: new Date() })
      .where(eq(schema.leads.id, lead.id));
    await t.insert(schema.leadActivities).values({
      organizationId: ctx.organizationId,
      leadId: lead.id,
      kind: "note",
      createdBy: ctx.userId,
      text: m
        ? `Menu retenu : ${m.name} (${perPersonTtc(m.lines).round().toFixed().replace(".", ",")} € TTC par personne).`
        : "Menu retenu retiré.",
    });
    await writeAudit(t, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "lead.set_menu",
      entityType: "lead",
      entityId: lead.id,
      before: { setMenuId: lead.setMenuId },
      after: { setMenuId: m?.id ?? null },
    });
  });
}

/** Menus de groupe et d'événement montrés sur le formulaire public de demande de groupe (en cours ou à venir). */
export async function publicGroupMenus(
  organizationId: string,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
) {
  // Appelée sans session (page publique) : filtrée par organisation et établissement de la page en ligne.
  const sm = schema.setMenus;
  const rows = await dbx
    .select()
    .from(sm)
    .where(
      and(
        eq(sm.organizationId, organizationId),
        eq(sm.establishmentId, establishmentId),
        eq(sm.active, true),
        inArray(sm.category, ["groupe", "evenement"]),
      ),
    )
    .orderBy(asc(sm.availableFrom), asc(sm.name));
  return rows
    .filter((m) => ["permanent", "en_cours", "a_venir"].includes(availability(m, today)))
    .map((m) => ({
      id: m.id,
      name: m.name,
      category: m.category,
      occasion: m.occasion,
      description: m.description,
      perPerson: perPersonTtc(m.lines).round().toFixed(),
      minGuests: m.minGuests,
      maxGuests: m.maxGuests,
      availableFrom: m.availableFrom,
      availableTo: m.availableTo,
    }));
}
