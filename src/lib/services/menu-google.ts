/**
 * Ma carte › Sur Google (v0.404) : la carte du jour de l'établissement envoyée au menu de sa fiche Google.
 * Un seul interrupteur (« Sur Google ») : activé, la carte part tout de suite, puis à chaque changement (carte modifiée,
 * nouvelle carte du jour selon les dates). Désactivé : plus rien n'est envoyé (le menu déjà chez Google reste tel quel).
 * Droits : `marketing.view` (voir), `marketing.manage` (activer, envoyer) ; établissement vérifié ; organisation de
 * démonstration refusée (aucun appel) ; chaque envoi audité. Allergènes envoyés seulement quand ils sont vérifiés.
 */
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { canHaveFoodMenus, GoogleError, updateFoodMenus, type GoogleFetcher } from "@/lib/google/business";
import { buildFoodMenus, type DishAllergens } from "@/lib/google/food-menus";
import { readSections } from "@/lib/carte/chat";
import { parseItems } from "@/lib/carte/rules";
import { accessToken, googleConfigured, establishmentConnection, isConnected, locationOf, orgConnection, safeError } from "./google-connection";
import { allergenDishesUnchecked } from "./allergen-matrix";
import { menuCardPublicUrl, todayCardUnchecked } from "./menu-cards";
import { writeAudit } from "./audit";
import { requireEstablishment } from "./scope";

const E = schema.establishments;
export type MenuGoogle = NonNullable<typeof E.$inferSelect.menuGoogle>;
export type MenuGoogleState = { linked: boolean; auto: boolean; at: string | null; dishes: number | null; skipped: number | null; error: string | null; cardTitle: string | null };

async function linkedLocation(organizationId: string, establishmentId: string, dbx: DB) {
  const [o] = await dbx.select({ isDemo: schema.organizations.isDemo }).from(schema.organizations).where(eq(schema.organizations.id, organizationId));
  if (o?.isDemo) return null;
  if (!isConnected(await orgConnection(organizationId, dbx))) return null;
  return locationOf(await establishmentConnection(organizationId, establishmentId, dbx));
}

async function stateOf(organizationId: string, establishmentId: string, dbx: DB): Promise<MenuGoogle | null> {
  const [e] = await dbx.select({ m: E.menuGoogle }).from(E).where(and(eq(E.id, establishmentId), eq(E.organizationId, organizationId)));
  return e?.m ?? null;
}

/** État pour l'écran : fiche reliée ?, envoi automatique ?, dernier envoi ou erreur. */
export async function getMenuGoogle(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb): Promise<MenuGoogleState> {
  assertPermission(ctx, "marketing.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const linked = !!(await linkedLocation(ctx.organizationId, establishmentId, dbx));
  const m = await stateOf(ctx.organizationId, establishmentId, dbx);
  let cardTitle: string | null = null;
  if (m?.cardId) {
    const [c] = await dbx.select({ title: schema.menuCards.title }).from(schema.menuCards).where(and(eq(schema.menuCards.id, m.cardId), eq(schema.menuCards.organizationId, ctx.organizationId)));
    cardTitle = c?.title ?? null;
  }
  return { linked, auto: !!m?.auto, at: m?.at ?? null, dishes: m?.dishes ?? null, skipped: m?.skipped ?? null, error: m?.error ?? null, cardTitle };
}

/**
 * Envoie la carte du jour si elle a changé depuis le dernier envoi (ou `force`). Sans contrôle de droits : l'appelant le
 * fait. Rend l'état enregistré. Une erreur Google est gardée (affichée) sans lever.
 */
async function pushIfChanged(organizationId: string, establishmentId: string, userId: string | null, opts: { force?: boolean; now?: Date } = {}, dbx: DB, f?: GoogleFetcher): Promise<MenuGoogle> {
  const now = opts.now ?? new Date();
  const prev = (await stateOf(organizationId, establishmentId, dbx)) ?? { auto: false };
  const save = async (next: MenuGoogle) => { await dbx.update(E).set({ menuGoogle: next }).where(and(eq(E.id, establishmentId), eq(E.organizationId, organizationId))); return next; };
  const fail = (error: string) => save({ ...prev, error, errorAt: now.toISOString() });
  const location = await linkedLocation(organizationId, establishmentId, dbx);
  if (!location) return fail("Fiche Google non reliée (Marketing › Google › Connexion Google).");
  const card = await todayCardUnchecked(organizationId, establishmentId, now, dbx);
  if (!card) return fail("Aucune carte à envoyer.");
  const [src] = await dbx.select({ items: schema.menuCardSources.items }).from(schema.menuCardSources)
    .where(and(eq(schema.menuCardSources.id, card.sourceId), eq(schema.menuCardSources.organizationId, organizationId)));
  const items = parseItems(src?.items);
  const sections = readSections(items, { edits: card.edits, layout: card.layout });
  const allergens: DishAllergens[] = (await allergenDishesUnchecked(organizationId, dbx).catch(() => ({ dishes: [] }))).dishes
    .map((d) => ({ name: d.name, contains: d.contains, verified: d.undeclared.length === 0 }));
  const [e] = await dbx.select({ token: E.menuToken }).from(E).where(and(eq(E.id, establishmentId), eq(E.organizationId, organizationId)));
  const built = buildFoodMenus({ title: card.title, sections, allergens, sourceUrl: e?.token ? menuCardPublicUrl(e.token) : null });
  if (!built.dishes) return fail("Aucun plat avec un prix trouvé sur la carte.");
  if (!opts.force && prev.hash === built.hash && prev.cardId === card.id && !prev.error) return prev;
  try {
    const token = await accessToken(organizationId, dbx, f, now);
    if (!(await canHaveFoodMenus(token, location, f))) throw new GoogleError("Google n'accepte pas de menu sur cette fiche (catégorie de la fiche).");
    await updateFoodMenus(token, location, built.body, f);
  } catch (err) {
    return fail(safeError(err));
  }
  const next: MenuGoogle = { ...prev, cardId: card.id, hash: built.hash, at: now.toISOString(), dishes: built.dishes, skipped: built.skipped.length, error: null, errorAt: null };
  await save(next);
  await writeAudit(dbx, { organizationId, userId, action: "google.menu_update", entityType: "establishment", entityId: establishmentId,
    after: { cardId: card.id, dishes: built.dishes, skipped: built.skipped.slice(0, 20) } });
  return next;
}

/** Interrupteur « Sur Google » : activé, la carte du jour part tout de suite. */
export async function setMenuGoogleAuto(ctx: AccessContext, establishmentId: string, on: boolean, dbx: DB = defaultDb, f?: GoogleFetcher): Promise<MenuGoogleState> {
  assertPermission(ctx, "marketing.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const prev = (await stateOf(ctx.organizationId, establishmentId, dbx)) ?? { auto: false };
  if (on && !(await linkedLocation(ctx.organizationId, establishmentId, dbx))) throw new GoogleError("Reliez d'abord la fiche Google (Marketing › Google).");
  await dbx.update(E).set({ menuGoogle: { ...prev, auto: on, error: null } }).where(and(eq(E.id, establishmentId), eq(E.organizationId, ctx.organizationId)));
  await writeAudit(dbx, { organizationId: ctx.organizationId, userId: ctx.userId, action: on ? "google.menu_auto_on" : "google.menu_auto_off", entityType: "establishment", entityId: establishmentId, after: { auto: on } });
  if (on) await pushIfChanged(ctx.organizationId, establishmentId, ctx.userId, { force: true }, dbx, f);
  return getMenuGoogle(ctx, establishmentId, dbx);
}

/**
 * Passe du planificateur : pour chaque établissement en envoi automatique, renvoie la carte du jour à Google si elle a
 * changé (modification enregistrée, ou autre carte selon les dates). Une erreur est gardée et retentée à la passe suivante,
 * au plus une fois par heure.
 */
export async function runMenuGoogleSync(now: Date = new Date(), dbx: DB = defaultDb, f?: GoogleFetcher) {
  const out = { checked: 0, sent: 0, failed: 0 };
  if (!googleConfigured()) return out;
  const rows = await dbx.select({ id: E.id, organizationId: E.organizationId, m: E.menuGoogle }).from(E)
    .innerJoin(schema.organizations, eq(schema.organizations.id, E.organizationId))
    .where(and(isNotNull(E.menuGoogle), eq(schema.organizations.isDemo, false), isNull(schema.organizations.suspendedAt)));
  for (const r of rows) {
    if (!r.m?.auto) continue;
    if (r.m.error && r.m.errorAt && now.getTime() - Date.parse(r.m.errorAt) < 3_600_000) continue;
    out.checked++;
    try {
      const before = r.m.at ?? null;
      const next = await pushIfChanged(r.organizationId, r.id, null, { now }, dbx, f);
      if (next.error) out.failed++;
      else if (next.at !== before) out.sent++;
    } catch (err) {
      out.failed++;
      console.error("[ma-carte] menu Google", r.id, err instanceof Error ? err.message : err);
    }
  }
  return out;
}
