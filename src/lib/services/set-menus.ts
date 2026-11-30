/**
 * Menus prédéfinis (v0.106) : formules de la carte, menus de groupe et d'événement datés, proposés automatiquement
 * aux demandes de groupe et repris ligne à ligne dans le devis ; coût matière estimé depuis les fiches techniques liées.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { D, Money } from "@/lib/finance";
import { MENU_CATEGORIES, OCCASIONS, availability, matchMenus, perPersonTtc } from "@/lib/set-menus/rules";
import { writeAudit } from "./audit";
import { getLead } from "./commercial";
import { listRecipes } from "./stock";
import { requireEstablishment, resolveEstablishmentScope } from "./scope";

export class SetMenuError extends Error {}
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide");
const optDate = isoDate.optional().nullable().or(z.literal("")).transform((v) => v || null);
const optInt = z.union([z.coerce.number().int("Nombre entier").min(1, "Nombre de personnes invalide").max(5000), z.literal(""), z.null(), z.undefined()]).transform((v) => (v === "" || v == null ? null : Number(v)));
const price = z.string().trim().transform((v) => v.replace(/[\s  €]/g, "").replace(",", ".")).refine((v) => /^\d{1,7}(\.\d{1,2})?$/.test(v), "Prix TTC par personne invalide (ex. 45,00)");

export const setMenuSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  name: z.string().trim().min(2, "Nom du menu obligatoire").max(120),
  category: z.enum(MENU_CATEGORIES.map((c) => c.code) as [string, ...string[]], { message: "Catégorie invalide" }),
  occasion: z.string().optional().nullable().transform((v) => v || null).refine((v) => v === null || OCCASIONS.some((o) => o.code === v), "Occasion invalide"),
  description: z.string().trim().max(2000).optional().nullable().transform((v) => v || null),
  lines: z.array(z.object({
    label: z.string().trim().min(1, "Désignation obligatoire").max(160),
    description: z.string().trim().max(500).optional().nullable().transform((v) => v || null),
    unitPriceTtc: price,
    vatRate: z.enum(["0", "5.5", "10", "20"], { message: "Taux de TVA invalide" }),
  })).min(1, "Ajoutez au moins une ligne (le menu et son prix par personne)").max(10),
  minGuests: optInt,
  maxGuests: optInt,
  availableFrom: optDate,
  availableTo: optDate,
  recipeIds: z.array(z.string().uuid()).max(20).default([]),
  active: z.boolean().default(true),
}).refine((v) => v.minGuests === null || v.maxGuests === null || v.minGuests <= v.maxGuests, { message: "Le minimum de convives dépasse le maximum" })
  .refine((v) => !v.availableFrom || !v.availableTo || v.availableFrom <= v.availableTo, { message: "La date de fin précède la date de début" })
  .refine((v) => v.category !== "evenement" || (!!v.availableFrom && !!v.availableTo), { message: "Un menu d'événement a des dates de début et de fin" });
export type SetMenuInput = z.input<typeof setMenuSchema>;
export type SetMenu = typeof schema.setMenus.$inferSelect;

async function load(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new SetMenuError("Menu introuvable.");
  const [m] = await dbx.select().from(schema.setMenus).where(and(eq(schema.setMenus.id, id), eq(schema.setMenus.organizationId, ctx.organizationId)));
  if (!m) throw new SetMenuError("Menu introuvable.");
  await requireEstablishment(ctx, m.establishmentId, dbx).catch(() => { throw new SetMenuError("Menu introuvable."); });
  return m;
}

async function checkRecipes(ctx: AccessContext, ids: string[], dbx: DB) {
  if (!ids.length) return;
  const found = await dbx.select({ id: schema.recipes.id }).from(schema.recipes).where(and(eq(schema.recipes.organizationId, ctx.organizationId), inArray(schema.recipes.id, ids)));
  if (found.length !== new Set(ids).size) throw new SetMenuError("Fiche technique introuvable.");
}

export async function saveSetMenu(ctx: AccessContext, id: string | null, input: SetMenuInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "quotes.manage");
  const v = setMenuSchema.parse(input);
  await requireEstablishment(ctx, v.establishmentId, dbx);
  await checkRecipes(ctx, v.recipeIds, dbx);
  const values = { ...v, recipeIds: [...new Set(v.recipeIds)], updatedAt: new Date() };
  const sm = schema.setMenus;
  let row: SetMenu;
  if (id) {
    const before = await load(ctx, id, dbx);
    [row] = await dbx.update(sm).set(values).where(eq(sm.id, id)).returning() as [SetMenu];
    await writeAudit(dbx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "set_menu.update", entityType: "set_menu", entityId: id, before: { name: before.name, lines: before.lines }, after: { name: v.name, lines: v.lines } });
  } else {
    [row] = await dbx.insert(sm).values({ organizationId: ctx.organizationId, ...values, createdBy: ctx.userId }).returning() as [SetMenu];
    await writeAudit(dbx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "set_menu.create", entityType: "set_menu", entityId: row.id, after: { name: v.name, category: v.category } });
  }
  return row;
}

export async function deleteSetMenu(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "quotes.manage");
  const m = await load(ctx, id, dbx);
  await dbx.delete(schema.setMenus).where(eq(schema.setMenus.id, id));
  await writeAudit(dbx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "set_menu.delete", entityType: "set_menu", entityId: id, before: { name: m.name } });
}

/** Coût matière par personne (fiches liées, une portion chacune), seulement pour qui voit les fiches ; null si un coût manque. */
async function costs(ctx: AccessContext, menus: SetMenu[], dbx: DB) {
  const out = new Map<string, { cost: Money | null; foodCostPct: string | null; missing: number }>();
  if (!hasPermission(ctx.role, "recipes.view") || !menus.some((m) => m.recipeIds.length)) return out;
  const recipes = await listRecipes(ctx, { includeArchived: true }, dbx);
  const byId = new Map(recipes.map((r) => [r.recipe.id, r.cost.costPerPortion]));
  for (const m of menus) {
    if (!m.recipeIds.length) continue;
    const parts = m.recipeIds.map((id) => byId.get(id) ?? null);
    const missing = parts.filter((p) => p === null).length;
    const cost = missing ? null : parts.reduce((s: Money, p) => s.add(p!), Money.of("0"));
    // Coût rapporté au prix HT des lignes alimentaires (TVA 5,5 ou 10 %), arrondi à 0,1 %.
    const foodHt = m.lines.filter((l) => l.vatRate === "10" || l.vatRate === "5.5").reduce((s: Money, l) => s.add(Money.of(l.unitPriceTtc).div(new D(1).plus(new D(l.vatRate).div(100)))), Money.of("0"));
    const foodCostPct = cost && !foodHt.isZero() ? cost.amount.div(foodHt.amount).times(100).toDecimalPlaces(1).toFixed(1) : null;
    out.set(m.id, { cost: cost ? cost.round() : null, foodCostPct, missing });
  }
  return out;
}

export async function listSetMenus(ctx: AccessContext, selection: string | "all", today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "quotes.view");
  const ids = await resolveEstablishmentScope(ctx, selection, dbx);
  if (!ids.length) return [];
  const sm = schema.setMenus;
  const rows = await dbx.select({ m: sm, establishment: schema.establishments.name }).from(sm).innerJoin(schema.establishments, eq(schema.establishments.id, sm.establishmentId))
    .where(and(eq(sm.organizationId, ctx.organizationId), inArray(sm.establishmentId, ids))).orderBy(asc(sm.category), asc(sm.availableFrom), asc(sm.name));
  const c = await costs(ctx, rows.map((r) => r.m), dbx);
  return rows.map((r) => ({ ...r.m, establishment: r.establishment, perPerson: perPersonTtc(r.m.lines).round().toFixed(), state: availability(r.m, today), cost: c.get(r.m.id) ?? null }));
}

export async function getSetMenu(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "quotes.view");
  return load(ctx, id, dbx);
}

const summary = (m: SetMenu) => ({ id: m.id, name: m.name, category: m.category, occasion: m.occasion, perPerson: perPersonTtc(m.lines).round().toFixed() });

/**
 * Menus proposés pour une demande de groupe : date, convives et budget de la demande.
 * Le menu choisi (par le client en ligne ou par l'équipe) est renvoyé à part, même s'il ne correspond plus.
 */
export async function menusForLead(ctx: AccessContext, leadId: string, today: string, dbx: DB = defaultDb) {
  const { lead } = await getLead(ctx, leadId, today, dbx);
  const sm = schema.setMenus;
  const menus = await dbx.select().from(sm).where(and(eq(sm.organizationId, ctx.organizationId), eq(sm.establishmentId, lead.establishmentId), eq(sm.active, true)));
  const [chosenRow] = lead.setMenuId ? await dbx.select().from(sm).where(and(eq(sm.id, lead.setMenuId), eq(sm.organizationId, ctx.organizationId))) : [];
  const chosen = chosenRow ? { ...summary(chosenRow), total: lead.guests ? perPersonTtc(chosenRow.lines).mul(String(lead.guests)).round().toFixed() : null } : null;
  const proposals = matchMenus(menus.filter((m) => m.id !== chosenRow?.id), { eventDate: lead.eventDate, guests: lead.guests, budgetTtc: lead.budgetTtc }, today).slice(0, 5)
    .map((x) => ({ ...summary(x.menu), total: x.total?.round().toFixed() ?? null, withinBudget: x.withinBudget, reasons: x.reasons }));
  return { chosen, proposals };
}

/** Retient (ou retire) un menu pour la demande : noté dans l'historique, repris par « Créer le devis ». */
export async function chooseLeadMenu(ctx: AccessContext, leadId: string, menuId: string | null, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "quotes.manage");
  const { lead } = await getLead(ctx, leadId, today, dbx);
  const m = menuId ? await load(ctx, menuId, dbx) : null;
  if (m && m.establishmentId !== lead.establishmentId) throw new SetMenuError("Ce menu appartient à un autre établissement.");
  await dbx.transaction(async (t) => {
    await t.update(schema.leads).set({ setMenuId: m?.id ?? null, updatedAt: new Date() }).where(eq(schema.leads.id, lead.id));
    await t.insert(schema.leadActivities).values({ organizationId: ctx.organizationId, leadId: lead.id, kind: "note", createdBy: ctx.userId,
      text: m ? `Menu retenu : ${m.name} (${perPersonTtc(m.lines).round().toFixed().replace(".", ",")} € TTC par personne).` : "Menu retenu retiré." });
    await writeAudit(t as unknown as DB, { organizationId: ctx.organizationId, userId: ctx.userId, action: "lead.set_menu", entityType: "lead", entityId: lead.id, before: { setMenuId: lead.setMenuId }, after: { setMenuId: m?.id ?? null } });
  });
}

/** Menus de groupe et d'événement montrés sur le formulaire public de demande de groupe (en cours ou à venir). */
export async function publicGroupMenus(organizationId: string, establishmentId: string, today: string, dbx: DB = defaultDb) {
  // Appelée sans session (page publique) : filtrée par organisation et établissement de la page en ligne.
  const sm = schema.setMenus;
  const rows = await dbx.select().from(sm).where(and(eq(sm.organizationId, organizationId), eq(sm.establishmentId, establishmentId), eq(sm.active, true), inArray(sm.category, ["groupe", "evenement"])))
    .orderBy(asc(sm.availableFrom), asc(sm.name));
  return rows.filter((m) => ["permanent", "en_cours", "a_venir"].includes(availability(m, today)))
    .map((m) => ({ id: m.id, name: m.name, category: m.category, occasion: m.occasion, description: m.description, perPerson: perPersonTtc(m.lines).round().toFixed(), minGuests: m.minGuests, maxGuests: m.maxGuests, availableFrom: m.availableFrom, availableTo: m.availableTo }));
}
