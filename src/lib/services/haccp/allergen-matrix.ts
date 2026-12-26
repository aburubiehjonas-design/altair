/**
 * Matrice des allergènes (v0.172) : plats vendus × 14 allergènes réglementaires (règlement UE 1169/2011, annexe II),
 * calculés depuis les produits et les sous-recettes des fiches techniques. Imprimable et datée, plus une page publique
 * par établissement (QR à poser en salle) où le client filtre les plats selon ce qu'il ne mange pas.
 * L'information reste sous la responsabilité de l'exploitant. Un produit sans allergène déclaré et non vérifié est « à vérifier » :
 * en interne il est nommé ; sur la page publique, le plat n'est jamais présenté comme convenant (« demandez au personnel »).
 */
import { anyUuid } from "@/lib/db/uuid-list";
import { randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { organisationOuverte } from "@/lib/services/core/access";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { mergeAllergens, type AllergenCode } from "@/lib/recipes/allergens";
import { COURSES, loadRecipeGraphUnchecked } from "@/lib/services/purchasing/recipes";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";
import { recommenceSiDoublon } from "@/lib/db/deux-personnes";

export type MatrixDish = {
  id: string;
  name: string;
  course: string;
  courseLabel: string;
  contains: AllergenCode[];
  traces: AllergenCode[];
  /** Produits de la fiche (sous-recettes comprises) sans allergène ni trace déclaré et non vérifiés, ou composants introuvables : à vérifier. */
  undeclared: string[];
};

/** Calcul sans contrôle de droits (l'appelant le fait) : carte vendue, hors préparations de base et fiches archivées. */
export async function allergenDishesUnchecked(
  organizationId: string,
  dbx: DB = defaultDb,
): Promise<{
  dishes: MatrixDish[];
  unpriced: string[];
  updatedAt: Date | null;
  /** Produits aux allergènes non vérifiés utilisés par la carte, pour les ouvrir d'un clic (C03-266). */
  toVerify: { id: string; name: string }[];
}> {
  const ctx = { organizationId } as AccessContext;
  const graph = await loadRecipeGraphUnchecked(ctx, dbx);
  const itemIds = [...new Set(graph.flatMap((g) => g.lines.flatMap((l) => (l.itemId ? [l.itemId] : []))))];
  const I = schema.purchaseItems;
  const items = itemIds.length
    ? await dbx
        .select({
          id: I.id,
          name: I.name,
          allergens: I.allergens,
          traces: I.allergenTraces,
          verifiedAt: I.allergensVerifiedAt,
          updatedAt: I.updatedAt,
        })
        .from(I)
        .where(and(eq(I.organizationId, organizationId), anyUuid(I.id, itemIds)))
    : [];
  const itemsById = new Map(items.map((i) => [i.id, i]));
  const byId = new Map(graph.map((g) => [g.recipe.id, g]));
  const memo = new Map<string, { contains: AllergenCode[]; traces: AllergenCode[]; undeclared: Set<string> }>();
  const walk = (
    rid: string,
    seen: Set<string> = new Set(),
  ): { contains: AllergenCode[]; traces: AllergenCode[]; undeclared: Set<string> } => {
    const m = memo.get(rid);
    if (m) return m;
    const g = byId.get(rid);
    // Fiche introuvable ou boucle : la composition est inconnue, donc jamais « sans allergène ».
    if (!g || seen.has(rid))
      return {
        contains: [],
        traces: [],
        undeclared: new Set([g ? `${g.recipe.name} (composition en boucle)` : "Sous-recette introuvable"]),
      };
    const next = new Set(seen).add(rid);
    const undeclared = new Set<string>();
    // Fiche sans aucun ingrédient (v0.383) : rien ne prouve que le plat est sans allergène, il reste « à vérifier ».
    if (!g.lines.length) undeclared.add(`${g.recipe.name} (fiche technique sans ingrédient)`);
    const parts = g.lines.map((l) => {
      if (l.itemId) {
        const it = itemsById.get(l.itemId);
        if (!it) undeclared.add("Produit introuvable");
        // Allergènes non vérifiés sur l'étiquette ou la fiche fournisseur : la liste peut être incomplète, même si un
        // allergène est déjà coché. Le plat reste « Demandez au personnel », jamais « Convient » (REG-002).
        else if (!it.verifiedAt) undeclared.add(it.name);
        return { contains: it?.allergens ?? [], traces: it?.traces ?? [] };
      }
      if (!l.subRecipeId) {
        undeclared.add("Ligne sans produit");
        return { contains: [], traces: [] };
      }
      const sub = walk(l.subRecipeId, next);
      sub.undeclared.forEach((n) => undeclared.add(n));
      return sub;
    });
    const merged = mergeAllergens([{ contains: g.recipe.allergens, traces: g.recipe.allergenTraces }, ...parts]);
    const out = { ...merged, undeclared };
    memo.set(rid, out);
    return out;
  };
  const order = new Map<string, number>(COURSES.map((c, i) => [c.code, i]));
  const plates = graph.filter((g) => !g.recipe.archivedAt && g.recipe.course !== "preparation");
  const live = plates.filter((g) => g.recipe.sellingPriceTtc !== null);
  // C01-098 : fiches de plat sans prix de vente, absentes de la carte. L'écran de l'équipe le dit au lieu de se taire.
  const unpriced = plates
    .filter((g) => g.recipe.sellingPriceTtc === null)
    .map((g) => g.recipe.name)
    .sort((a, b) => a.localeCompare(b, "fr"));
  const dishes = live
    .map((g) => {
      const a = walk(g.recipe.id);
      return {
        id: g.recipe.id,
        name: g.recipe.name,
        course: g.recipe.course,
        courseLabel: COURSES.find((c) => c.code === g.recipe.course)?.label ?? g.recipe.course,
        contains: a.contains,
        traces: a.traces,
        undeclared: [...a.undeclared].sort((x, y) => x.localeCompare(y, "fr")),
      };
    })
    .sort((a, b) => (order.get(a.course) ?? 99) - (order.get(b.course) ?? 99) || a.name.localeCompare(b.name, "fr"));
  const waiting = new Set(dishes.flatMap((d) => d.undeclared));
  const toVerify = items
    .filter((i) => !i.verifiedAt && waiting.has(i.name))
    .map((i) => ({ id: i.id, name: i.name }))
    .sort((a, b) => a.name.localeCompare(b.name, "fr"));
  const stamps = [...graph.map((g) => g.recipe.updatedAt), ...items.map((i) => i.updatedAt)]
    .filter((d): d is Date => !!d)
    .map((d) => new Date(d).getTime());
  return { dishes, unpriced, updatedAt: stamps.length ? new Date(Math.max(...stamps)) : null, toVerify };
}

export async function allergenMatrix(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.view");
  return allergenDishesUnchecked(ctx.organizationId, dbx);
}

const P = schema.allergenPages;

export async function getAllergenPage(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [row] = await dbx
    .select()
    .from(P)
    .where(and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, establishmentId)));
  return row ?? null;
}

/** Active la page publique (crée l'adresse au premier appel), la désactive, ou change d'adresse (l'ancien QR ne marche plus). */
export const setAllergenPage = recommenceSiDoublon(setAllergenPageUneFois);
async function setAllergenPageUneFois(
  ctx: AccessContext,
  establishmentId: string,
  action: "activer" | "desactiver" | "nouvelle_adresse",
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "recipes.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    const [cur] = await tx
      .select()
      .from(P)
      .where(and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, establishmentId)));
    const token = randomBytes(15).toString("base64url");
    let after;
    if (!cur) {
      if (action === "desactiver") return null;
      [after] = await tx
        .insert(P)
        .values({ organizationId: ctx.organizationId, establishmentId, token, enabled: true, createdBy: ctx.userId })
        .returning();
    } else {
      [after] = await tx
        .update(P)
        .set({
          enabled: action !== "desactiver",
          ...(action === "nouvelle_adresse" ? { token } : {}),
          updatedAt: new Date(),
        })
        .where(eq(P.id, cur.id))
        .returning();
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: `allergen_page.${action}`,
      entityType: "allergen_page",
      entityId: after!.id,
      before: cur ?? null,
      after,
    });
    return after!;
  });
}

/**
 * Audit 60 métiers A-20 (v0.561) : choisit les plats que l'établissement sert. Les fiches de la société restent
 * communes ; on retient seulement celles à MASQUER, pour qu'un nouveau plat apparaisse par défaut (jamais oublié).
 */
export async function setAllergenPageDishes(
  ctx: AccessContext,
  establishmentId: string,
  shownRecipeIds: string[],
  dbx: DB = defaultDb,
  /** Plats proposés à l'écran, cochés ou non ; sans cette liste, tous les plats actuels. */
  listedRecipeIds?: string[],
) {
  assertPermission(ctx, "recipes.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const { dishes } = await allergenDishesUnchecked(ctx.organizationId, dbx);
  const shown = new Set(shownRecipeIds);
  // C01-164 : un plat ajouté pendant que la page était ouverte n'était pas dans la liste envoyée. Il était masqué aux
  // clients sans que personne l'ait décoché : seul un plat vu à l'écran peut l'être.
  const listed = listedRecipeIds ? new Set(listedRecipeIds) : null;
  const off = dishes.filter((d) => !shown.has(d.id) && (!listed || listed.has(d.id))).map((d) => d.id);
  return dbx.transaction(async (tx) => {
    const [cur] = await tx
      .select()
      .from(P)
      .where(and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, establishmentId)));
    if (!cur) throw new AllergenPageError("Activez d'abord la page publique de cet établissement.");
    // Un plat déjà masqué mais absent de l'écran (prix de vente retiré un temps) reste masqué.
    const kept = listed ? (cur.hiddenRecipeIds ?? []).filter((id) => !listed.has(id)) : [];
    const hidden = [...new Set([...off, ...kept])];
    const [after] = await tx
      .update(P)
      .set({ hiddenRecipeIds: hidden, updatedAt: new Date() })
      .where(eq(P.id, cur.id))
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "allergen_page.plats",
      entityType: "allergen_page",
      entityId: cur.id,
      before: { hidden: cur.hiddenRecipeIds },
      after: { hidden },
    });
    return after!;
  });
}

export class AllergenPageError extends DomainError {}

/**
 * HACCP-10 : la page publique (QR en salle, sans connexion) ne recalcule plus toutes les fiches à chaque scan. Résultat
 * gardé 60 s par société (court : une correction d'allergène apparaît vite), 200 sociétés au plus en mémoire.
 */
export const PUBLIC_ALLERGENS_TTL_MS = 60_000;
const publicCache = new Map<
  string,
  { at: number; stamp: string; value: Promise<Awaited<ReturnType<typeof allergenDishesUnchecked>>> }
>();
/**
 * Audit 60 métiers A-20 (v0.561) : le cache est aussi vidé dès qu'une fiche technique ou un produit change (dernière
 * date de modification relue à chaque scan, une requête légère) : une correction d'allergène s'affiche aussitôt.
 */
async function lastAllergenChange(organizationId: string, dbx: DB): Promise<string> {
  const r = await dbx.execute(sql`
    SELECT concat_ws('|',
      (SELECT max(updated_at)::text FROM recipes WHERE organization_id = ${organizationId}),
      (SELECT max(updated_at)::text FROM purchase_items WHERE organization_id = ${organizationId}),
      (SELECT count(*)::text || ':' || coalesce(max(created_at)::text, '') FROM recipe_lines WHERE organization_id = ${organizationId})
    ) AS at`);
  return String((r.rows[0] as { at: unknown } | undefined)?.at ?? "");
}
async function publicDishesCached(organizationId: string, dbx: DB, now = Date.now()) {
  const stamp = await lastAllergenChange(organizationId, dbx);
  const hit = publicCache.get(organizationId);
  if (hit && hit.stamp === stamp && now - hit.at < PUBLIC_ALLERGENS_TTL_MS) return hit.value;
  const value = allergenDishesUnchecked(organizationId, dbx);
  value.catch(() => publicCache.delete(organizationId));
  publicCache.delete(organizationId);
  publicCache.set(organizationId, { at: now, stamp, value });
  while (publicCache.size > 200) publicCache.delete(publicCache.keys().next().value!);
  return value;
}
/** Vide le cache de la page publique (tests, ou après une modification). */
export function clearPublicAllergensCache() {
  publicCache.clear();
}

/** Page publique (sans connexion) : null si l'adresse est inconnue ou désactivée. */
export async function publicAllergenMenu(token: string, dbx: DB = defaultDb) {
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) return null;
  const [row] = await dbx
    .select({ page: P, name: schema.establishments.name, city: schema.establishments.city })
    .from(P)
    .innerJoin(schema.establishments, eq(schema.establishments.id, P.establishmentId))
    .where(and(eq(P.token, token), eq(P.enabled, true), organisationOuverte(P.organizationId)));
  if (!row) return null;
  const { dishes, updatedAt } = await publicDishesCached(row.page.organizationId, dbx);
  const hidden = new Set(row.page.hiddenRecipeIds ?? []);
  return {
    establishmentName: row.name,
    city: row.city,
    updatedAt,
    dishes: dishes
      .filter((d) => !hidden.has(d.id))
      .map(({ undeclared, ...d }) => ({ ...d, unverified: undeclared.length > 0 })),
  };
}

/**
 * Allergènes vus depuis le HACCP (v0.383) : même calcul que la matrice des fiches techniques, ouvert à l'équipe HACCP
 * (tablette de l'établissement comprise) pour répondre à un client. Lecture seule, carte de la société.
 */
export async function haccpAllergens(ctx: AccessContext, establishmentId?: string | null, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  const all = await allergenDishesUnchecked(ctx.organizationId, dbx);
  if (!establishmentId) return all;
  // K-580 (audit HACCP 100/100, tour 1) : l'écran de l'équipe suit la carte de l'établissement choisie pour la page
  // publique (plats décochés = pas servis ici) ; sans réglage, toute la carte de la société.
  await requireEstablishment(ctx, establishmentId, dbx);
  const [row] = await dbx
    .select({ hidden: P.hiddenRecipeIds })
    .from(P)
    .where(and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, establishmentId)));
  const hidden = new Set(row?.hidden ?? []);
  return hidden.size ? { ...all, dishes: all.dishes.filter((d) => !hidden.has(d.id)) } : all;
}
