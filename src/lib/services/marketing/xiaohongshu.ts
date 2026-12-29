/**
 * Xiaohongshu (Marketing, v0.791) : compte relié par établissement, publications préparées en chinois, rappels et chiffres
 * recopiés. AUCUN appel à Xiaohongshu : publier et commenter depuis un logiciel n'est pas ouvert (vérifié le 22/12/2026) et
 * les comptes tenus par un robot sont fermés. ALTAIR prépare et sonne ; une personne appuie sur Publier.
 */
import { namesAnotherPlace } from "@/lib/services/marketing/post-facts";
import { PHOTO_LIBRARY_MAX, newestUnusedFirst } from "@/lib/social/photo-order";
import { eq, and, ne, isNull, isNotNull, asc } from "drizzle-orm";
import { type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { recommenceSiDoublon } from "@/lib/db/deux-personnes";
import { requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { isHHMM, parisDay } from "@/lib/social/rules";
import { photoSubject } from "@/lib/google-posts/rules";
import { dishKey, dishInChinese } from "@/lib/xiaohongshu/dishes";
import { len, parseProfile, type XhsFacts } from "@/lib/xiaohongshu/rules";
import {
  loadProfile,
  XiaohongshuError,
  E,
  F,
  loadFacts,
  R,
  activeMenus,
  photoQueue,
  menuSubject,
  freshPhoto,
  loadPost,
} from "@/lib/services/marketing/xiaohongshu-commun";

export async function getXhsProfile(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  return loadProfile(ctx.organizationId, e.id, dbx);
}

/** Deux personnes au même instant : la clé du compte refuse la seconde, qui relit alors la ligne de la première. */
export const linkXhsAccount = recommenceSiDoublon(linkXhsAccountUneFois);
async function linkXhsAccountUneFois(
  ctx: AccessContext,
  input: { establishmentId: string; name: string; profile: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.manage");
  const e = await requireEstablishment(ctx, input.establishmentId, dbx);
  const name = input.name.trim();
  if (!name) throw new XiaohongshuError("Écrivez le nom du compte, tel qu'il s'affiche sur Xiaohongshu.");
  if (len(name) > 60) throw new XiaohongshuError("Nom du compte trop long (60 caractères au plus).");
  const key = parseProfile(input.profile);
  if (!key) throw new XiaohongshuError("Ce lien n'est pas un profil Xiaohongshu.");
  const [other] = await dbx
    .select({ name: E.name })
    .from(F)
    .innerJoin(E, eq(E.id, F.establishmentId))
    .where(and(eq(F.organizationId, ctx.organizationId), eq(F.accountKey, key), ne(F.establishmentId, e.id)));
  if (other) throw new XiaohongshuError("Ce compte est déjà relié à un autre de vos établissements.");
  const now = new Date();
  const link = { accountName: name, accountKey: key, linkedAt: now, linkedBy: ctx.userId };
  await dbx.transaction(async (tx) => {
    const before = await loadProfile(ctx.organizationId, e.id, tx);
    await tx
      .insert(F)
      .values({ establishmentId: e.id, organizationId: ctx.organizationId, ...link, updatedBy: ctx.userId })
      .onConflictDoUpdate({ target: F.establishmentId, set: { ...link, updatedBy: ctx.userId, updatedAt: now } });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "xiaohongshu.link",
      entityType: "establishment",
      entityId: e.id,
      before: { accountName: before.accountName, accountKey: before.accountKey },
      after: { accountName: name, accountKey: key },
    });
  });
}

export async function unlinkXhsAccount(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    const before = await loadProfile(ctx.organizationId, e.id, tx);
    if (!before.linked) return;
    await tx
      .update(F)
      .set({
        accountName: null,
        accountKey: null,
        linkedAt: null,
        linkedBy: null,
        updatedBy: ctx.userId,
        updatedAt: new Date(),
      })
      .where(and(eq(F.establishmentId, e.id), eq(F.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "xiaohongshu.unlink",
      entityType: "establishment",
      entityId: e.id,
      before: { accountName: before.accountName, accountKey: before.accountKey },
      after: null,
    });
  });
}

const AUTO_KEYS = [
  "autoPhotos",
  "autoClosures",
  "autoMenus",
  "autoInstagram",
  "remindPublish",
  "remindComments",
  "autoReady",
] as const;
const FACT_KEYS = ["menuZh", "alipay"] as const;
export type XhsSettings = Partial<Record<(typeof AUTO_KEYS)[number] | (typeof FACT_KEYS)[number], boolean>>;

/** Enregistre les cases cochées (automatique, ou infos des réponses) ; les autres réglages ne bougent pas. */
export async function saveXhsSettings(
  ctx: AccessContext,
  establishmentId: string,
  input: XhsSettings,
  now = new Date(),
  dbx: DB = defaultDb,
  /**
   * Jours (1 = lundi) et heure des publications avec photo ; absents : inchangés. `changedWeekdays` : les seuls jours que la
   * personne a cochés ou décochés, pour garder ceux qu'un collègue vient de changer (C07-249).
   */
  rhythm?: { weekdays?: number[]; time?: string; changedWeekdays?: number[] },
) {
  assertPermission(ctx, "marketing.manage");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const set: XhsSettings & { autoWeekdays?: number[]; autoTime?: string } = {};
  if (rhythm?.weekdays) {
    const days = [...new Set(rhythm.weekdays)].filter((d) => Number.isInteger(d) && d >= 1 && d <= 7).sort();
    if (!days.length) throw new XiaohongshuError("Choisissez au moins un jour.");
    set.autoWeekdays = days;
  }
  if (rhythm?.time !== undefined) {
    if (!isHHMM(rhythm.time)) throw new XiaohongshuError("Heure incomplète : écrivez-la comme 18:30.");
    set.autoTime = rhythm.time;
  }
  for (const k of [...AUTO_KEYS, ...FACT_KEYS]) if (typeof input[k] === "boolean") set[k] = input[k];
  if (!Object.keys(set).length) return;
  await dbx.transaction(async (tx) => {
    // Fiche créée si besoin, puis lue sous verrou : deux enregistrements au même instant se suivent (C07-261).
    await tx.insert(F).values({ establishmentId: e.id, organizationId: ctx.organizationId }).onConflictDoNothing();
    await tx.select({ id: F.establishmentId }).from(F).where(eq(F.establishmentId, e.id)).for("no key update");
    const before = await loadProfile(ctx.organizationId, e.id, tx);
    if (set.autoWeekdays && rhythm?.changedWeekdays) {
      const voulus = set.autoWeekdays;
      const touches = rhythm.changedWeekdays;
      const jours = [1, 2, 3, 4, 5, 6, 7].filter((d) =>
        (touches.includes(d) ? voulus : before.autoWeekdays).includes(d),
      );
      if (!jours.length) throw new XiaohongshuError("Choisissez au moins un jour.");
      set.autoWeekdays = jours;
    }
    // Sans validation, la sonnerie est le seul signal : elle ne peut pas être coupée.
    if (set.autoReady ?? before.autoReady) set.remindPublish = true;
    // Rien d'antérieur au moment où l'on coche n'est repris (vieux menus, vieilles publications Instagram).
    const starts = (["autoMenus", "autoInstagram"] as const).some((k) => set[k] && !before[k]);
    const values = { ...set, ...(starts ? { autoSince: now } : {}), updatedBy: ctx.userId, updatedAt: now };
    await tx
      .insert(F)
      .values({ establishmentId: e.id, organizationId: ctx.organizationId, ...values })
      .onConflictDoUpdate({ target: F.establishmentId, set: values });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "xiaohongshu.settings",
      entityType: "establishment",
      entityId: e.id,
      before: Object.fromEntries(Object.keys(set).map((k) => [k, before[k as keyof XhsSettings]])),
      after: set,
    });
  });
}

export async function getXhsFacts(
  ctx: AccessContext,
  establishmentId: string,
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<XhsFacts> {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  return loadFacts(ctx.organizationId, e.id, await loadProfile(ctx.organizationId, e.id, dbx), now, dbx);
}

/** Tout ce que l'écran « Préparer » propose : plats et menus avec leur prix, photos (jamais utilisées d'abord), faits. */
export async function xhsComposer(ctx: AccessContext, establishmentId: string, now = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const profile = await loadProfile(ctx.organizationId, e.id, dbx);
  const today = parisDay(now);
  const [facts, dishes, menus, photos] = await Promise.all([
    loadFacts(ctx.organizationId, e.id, profile, now, dbx),
    dbx
      .select({ id: R.id, name: R.name, price: R.sellingPriceTtc })
      .from(R)
      .where(and(eq(R.organizationId, ctx.organizationId), isNull(R.archivedAt), isNotNull(R.sellingPriceTtc)))
      .orderBy(asc(R.name))
      .limit(500),
    activeMenus(ctx.organizationId, e.id, today, dbx),
    photoQueue(ctx.organizationId, e.id, PHOTO_LIBRARY_MAX, dbx),
  ]);
  // Les 200 du choix, plus la photo de chaque plat vendu même ancienne : elle se choisit seule avec son plat (tour 36).
  const shown = new Set(newestUnusedFirst(photos).map((p) => p.id));
  const ids = new Set(dishes.map((d) => d.id)),
    names = new Set(dishes.map((d) => dishKey(d.name)));
  for (const p of photos) {
    const title = photoSubject(p.title);
    if ((p.recipeId && ids.has(p.recipeId)) || (title && names.has(dishKey(title)))) shown.add(p.id);
  }
  return {
    profile,
    facts,
    photosTotal: photos.length,
    dishes: dishes.map((d) => ({ ...d, zh: dishInChinese(d.name, profile.dishNames) })),
    menus: menus.map((m) => ({ id: m.id, subject: menuSubject(m) })),
    photos: photos
      .filter((p) => shown.has(p.id))
      .map((p) => ({
        id: p.id,
        title: photoSubject(p.title),
        recipeId: p.recipeId,
        used: !!p.lastUse,
      })),
  };
}

/**
 * Ce qui est coché ne prépare plus rien, faute de photo : toutes ont servi pour les jours choisis (C04-358), ou il n'y en a
 * aucune, et les fermetures, menus et reprises d'Instagram se taisent aussi. Rien ne le disait.
 */
export async function xhsPhotosManquantes(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<"aucune" | "epuisees" | null> {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const [f] = await dbx
    .select({ photos: F.autoPhotos, closures: F.autoClosures, menus: F.autoMenus, instagram: F.autoInstagram })
    .from(F)
    .where(and(eq(F.organizationId, ctx.organizationId), eq(F.establishmentId, e.id), isNotNull(F.accountKey)));
  if (!f || !(f.photos || f.closures || f.menus || f.instagram)) return null;
  const elsewhere = await namesAnotherPlace(ctx.organizationId, e.id, dbx);
  const queue = await photoQueue(ctx.organizationId, e.id, PHOTO_LIBRARY_MAX, dbx);
  if (!queue.some((q) => !elsewhere(q.title))) return "aucune";
  return f.photos && !(await freshPhoto(ctx.organizationId, e.id, dbx)) ? "epuisees" : null;
}
export async function getXhsPost(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  return loadPost(ctx, id, dbx);
}
