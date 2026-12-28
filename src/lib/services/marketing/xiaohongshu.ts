/**
 * Xiaohongshu (Marketing, v0.791) : compte relié par établissement, publications préparées en chinois, rappels et chiffres
 * recopiés. AUCUN appel à Xiaohongshu : publier et commenter depuis un logiciel n'est pas ouvert (vérifié le 22/12/2026) et
 * les comptes tenus par un robot sont fermés. ALTAIR prépare et sonne ; une personne appuie sur Publier.
 */
import { PHOTO_LIBRARY_MAX, newestUnusedFirst } from "@/lib/social/photo-order";
import { dejaFait } from "@/lib/marketing/deja-fait";
import { CHANGE_AVANT_SAISIE, CHANGE_AVANT_VALIDATION, versionXhs } from "@/lib/marketing/version-vue";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { allFor } from "@/lib/db/concurrency";
import { pluriel } from "@/lib/format/pluriel";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { recommenceSiDoublon } from "@/lib/db/deux-personnes";
import { DomainError } from "@/lib/errors";
import { moduleOuvert } from "@/lib/services/core/access";
import { requireEstablishment } from "@/lib/services/core/scope";
import { shownHours } from "@/lib/seo/consistency";
import { googleListingWeek } from "@/lib/services/marketing/seo";
import { mentionsAlcohol } from "@/lib/marketing/alcohol";
import {
  closedDays,
  dishStillServed,
  DISH_RETIRED,
  PHOTO_REMOVED,
  dishRetired,
  photoRemoved,
  menuDrinks,
} from "@/lib/services/marketing/post-facts";
import { writeAudit } from "@/lib/services/core/audit";
import { notify } from "@/lib/services/core/feedback";
import { membersWithAccess } from "@/lib/services/marketing/reputation-policy";
import { imageLooksWhole, addDaysIso, isHHMM, parisDay, parisInstant } from "@/lib/social/rules";
import { isoWeekday, photoSubject } from "@/lib/google-posts/rules";
import { openingHours } from "@/lib/seo/rules";
import { loadImageSafe } from "@/lib/images/safe-image";
import { CLOSED_THAT_DAY } from "@/lib/services/marketing/social-insights";
import { asText, asTexts, withoutInvisible } from "@/lib/web/action-args";
import { toDecimal } from "@/lib/finance";
import type { Figure } from "@/lib/finance/data-status";
import { dishInChinese, dishKey } from "@/lib/xiaohongshu/dishes";
import {
  AUTO_TIME,
  FRENCH_STYLES,
  METRICS,
  PHOTOS_MAX,
  checkPost,
  cleanTags,
  closureDates,
  commentReminder,
  euros,
  factLine,
  firstBlocking,
  hoursSentences,
  isKind,
  isParis,
  len,
  parseCount,
  parseProfile,
  propose,
  type Metric,
  type Subject,
  type XhsFacts,
  type XhsStatus,
} from "@/lib/xiaohongshu/rules";

const P = schema.xiaohongshuPosts,
  F = schema.xiaohongshuProfiles,
  M = schema.mediaAssets,
  E = schema.establishments,
  R = schema.recipes;
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Row = typeof P.$inferSelect;
export class XiaohongshuError extends DomainError {}
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const PHOTO_MIMES = ["image/jpeg", "image/png", "image/webp"];
const EDITABLE: XhsStatus[] = ["a_valider", "prete"];
const notFound = () => new XiaohongshuError("Publication introuvable.", { code: "introuvable" });

/* ──────────────── Compte et réglages ──────────────── */

const DEFAULTS = {
  accountName: null as string | null,
  accountKey: null as string | null,
  autoPhotos: false,
  autoClosures: false,
  autoMenus: false,
  autoInstagram: false,
  remindPublish: true,
  remindComments: true,
  autoReady: false,
  autoWeekdays: [2, 5] as number[],
  autoTime: AUTO_TIME,
  menuZh: false,
  alipay: false,
  dishNames: {} as Record<string, string>,
};
export type XhsProfile = typeof DEFAULTS & { linked: boolean };

async function loadProfile(organizationId: string, establishmentId: string, dbx: DB | Tx): Promise<XhsProfile> {
  const [r] = await dbx
    .select()
    .from(F)
    .where(and(eq(F.establishmentId, establishmentId), eq(F.organizationId, organizationId)));
  return { ...DEFAULTS, ...(r ?? {}), linked: !!r?.accountKey };
}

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
  /** Jours (1 = lundi) et heure des publications avec photo ; absents : inchangés. */
  rhythm?: { weekdays?: number[]; time?: string },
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
    const before = await loadProfile(ctx.organizationId, e.id, tx);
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

/* ──────────────── Faits du restaurant ──────────────── */

async function loadFacts(
  organizationId: string,
  establishmentId: string,
  profile: XhsProfile,
  now: Date,
  dbx: DB,
): Promise<XhsFacts> {
  const S = schema.reservationServices;
  const today = parisDay(now);
  const [[e], googleWeek, services, prices, closed] = await allFor(dbx, [
    () =>
      dbx
        .select({ line: E.addressLine, postalCode: E.postalCode, city: E.city, style: E.restaurantStyle })
        .from(E)
        .where(and(eq(E.id, establishmentId), eq(E.organizationId, organizationId))),
    () => googleListingWeek(organizationId, establishmentId, dbx),
    () =>
      dbx
        .select()
        .from(S)
        .where(and(eq(S.organizationId, organizationId), eq(S.establishmentId, establishmentId), eq(S.active, true))),
    () =>
      dbx
        .select({ price: R.sellingPriceTtc })
        .from(R)
        .where(
          and(
            eq(R.organizationId, organizationId),
            isNull(R.archivedAt),
            eq(R.course, "plat"),
            isNotNull(R.sellingPriceTtc),
          ),
        ),
    () => closedDays(organizationId, establishmentId, today, addDaysIso(today, 90), dbx),
  ]);
  const h = hoursSentences(shownHours(googleWeek, openingHours(services)));
  const list = prices
    .map((p) => p.price!)
    .filter((p) => toDecimal(p).gt(toDecimal("0")))
    .sort((a, b) => toDecimal(a).cmp(toDecimal(b)));
  const town = [e?.postalCode, e?.city].filter(Boolean).join(" ");
  return {
    paris: isParis(e?.postalCode, e?.city),
    french: !!e?.style && FRENCH_STYLES.includes(e.style),
    address: e?.line ? [e.line, town].filter(Boolean).join(", ") : null,
    hoursZh: h.zh,
    hoursFr: h.fr,
    mains: list.length ? { min: list[0]!, max: list.at(-1)! } : null,
    menuZh: profile.menuZh,
    alipay: profile.alipay,
    closedDays: closed,
  };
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

type SetMenu = typeof schema.setMenus.$inferSelect;
const menuSubject = (
  m: Pick<SetMenu, "name" | "lines" | "courses" | "availableFrom" | "availableTo">,
): Extract<Subject, { kind: "menu" }> => ({
  kind: "menu",
  name: m.name,
  price: m.lines.length === 1 ? m.lines[0]!.unitPriceTtc : null,
  courses: m.courses.length,
  from: m.availableFrom,
  to: m.availableTo,
});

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

function activeMenus(organizationId: string, establishmentId: string, today: string, dbx: DB) {
  const N = schema.setMenus;
  return dbx
    .select()
    .from(N)
    .where(
      and(
        eq(N.organizationId, organizationId),
        eq(N.establishmentId, establishmentId),
        eq(N.active, true),
        or(isNull(N.availableTo), gte(N.availableTo, today)),
      ),
    )
    .orderBy(asc(N.name))
    .limit(100);
}

/** Photos de l'établissement (sans les produits d'achat) : jamais montrées sur Xiaohongshu d'abord. */
async function photoQueue(organizationId: string, establishmentId: string, limit: number, dbx: DB) {
  // Dernière publication de chaque photo, calculée une fois pour toutes (et non photo par photo), comme pour Instagram.
  const uses = sql`(SELECT u.media_id, max(xp.scheduled_at) AS last_use FROM xiaohongshu_posts xp CROSS JOIN LATERAL unnest(xp.media_ids) AS u(media_id) WHERE xp.organization_id = ${organizationId} AND xp.establishment_id = ${establishmentId} AND xp.status <> 'annulee' GROUP BY u.media_id) AS uses`;
  const lastUse = sql<Date | null>`uses.last_use`;
  const rows = await dbx
    .select({ id: M.id, title: M.title, recipeId: M.recipeId, createdAt: M.createdAt, lastUse })
    .from(M)
    .leftJoin(uses, sql`uses.media_id = ${M.id}`)
    .where(
      and(
        eq(M.organizationId, organizationId),
        isNull(M.archivedAt),
        ne(M.source, "produit"),
        dishStillServed,
        inArray(M.mime, PHOTO_MIMES),
        or(isNull(M.establishmentId), eq(M.establishmentId, establishmentId)),
      ),
    )
    .orderBy(sql`${lastUse} ASC NULLS FIRST`, desc(M.createdAt), asc(M.id))
    .limit(limit);
  return rows.map((r) => ({ ...r, lastUse: r.lastUse ? new Date(r.lastUse) : null }));
}

/** Prochaine photo jamais utilisée ni écartée, ou null : « Publier les jours choisis » n'a alors plus rien à préparer. */
async function freshPhoto(org: string, est: string, dbx: DB) {
  const dropped = new Set(
    (
      await dbx
        .select({ ids: P.mediaIds })
        .from(P)
        .where(
          and(eq(P.organizationId, org), eq(P.establishmentId, est), eq(P.source, "photo"), eq(P.status, "annulee")),
        )
    ).flatMap((x) => x.ids),
  );
  return (await photoQueue(org, est, PHOTO_LIBRARY_MAX, dbx)).find((q) => !q.lastUse && !dropped.has(q.id)) ?? null;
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
  if (!(await photoQueue(ctx.organizationId, e.id, 1, dbx)).length) return "aucune";
  return f.photos && !(await freshPhoto(ctx.organizationId, e.id, dbx)) ? "epuisees" : null;
}

/* ──────────────── Publications ──────────────── */

/** `tenir` : la ligne reste à nous jusqu'à la fin de la transaction, le contrôle « rien n'a changé » vaut encore à l'écriture. */
async function loadPost(ctx: AccessContext, id: string, dbx: DB | Tx, tenir = false): Promise<Row> {
  if (!isUuid(id)) throw notFound();
  const q = dbx
    .select()
    .from(P)
    .where(and(eq(P.id, id), eq(P.organizationId, ctx.organizationId)));
  const [r] = tenir ? await q.for("no key update") : await q;
  if (!r) throw notFound();
  await requireEstablishment(ctx, r.establishmentId, dbx as DB);
  return r;
}
export async function getXhsPost(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  return loadPost(ctx, id, dbx);
}

const RECENT_MS = 90 * 86_400_000;
/** Publiées avant les 90 jours de `listXhsPosts`, les 100 plus récentes (tour 115) : elles n'étaient plus visibles nulle part. */
export async function listXhsOlder(ctx: AccessContext, establishmentId: string, now = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  return dbx
    .select({ id: P.id, title: P.title, label: P.label, publishedAt: P.publishedAt, scheduledAt: P.scheduledAt })
    .from(P)
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        eq(P.establishmentId, e.id),
        eq(P.status, "publiee"),
        lt(P.publishedAt, new Date(now.getTime() - RECENT_MS)),
      ),
    )
    .orderBy(desc(P.publishedAt))
    .limit(100);
}

/** À venir (les plus proches d'abord), puis publiées des 90 derniers jours (les plus récentes d'abord). */
export async function listXhsPosts(ctx: AccessContext, establishmentId: string, now = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const mine = and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, e.id));
  const [waiting, published] = await Promise.all([
    dbx
      .select()
      .from(P)
      .where(and(mine, inArray(P.status, ["a_valider", "prete", "programmee"])))
      // Les plus lointaines d'abord : jamais confirmées, 200 anciennes cachaient toutes les nouvelles (tour 181).
      .orderBy(desc(P.scheduledAt))
      .limit(200),
    dbx
      .select()
      .from(P)
      .where(and(mine, eq(P.status, "publiee"), gte(P.publishedAt, new Date(now.getTime() - RECENT_MS))))
      .orderBy(desc(P.publishedAt))
      .limit(200),
  ]);
  return { waiting: waiting.reverse(), published };
}

export interface XhsPostInput {
  id?: string | null;
  establishmentId: string;
  kind: string;
  label: string;
  title: string;
  body: string;
  /** Traduction du texte proposé, vide si le chinois a été modifié. */
  french: string;
  hashtags: string[];
  mediaIds: string[];
  /** « AAAA-MM-JJ » et « HH:MM », heure de Paris. */
  day: string;
  time: string;
  /** Nom chinois écrit par le restaurant pour un plat : gardé pour la prochaine fois. */
  dish?: { name: string; zh: string } | null;
  /** Empreinte de la publication affichée (`versionXhs`) : modifiée depuis par un collègue, rien n'est écrasé. */
  vue?: string | null;
}

/**
 * Saisie reçue en objet et non en formulaire : `asForm` ne passe pas dessus (tour 57). Mêmes gardes ici : un champ absent
 * devient vide, et les caractères invisibles d'un copier-coller partent (le caractère nul faisait échouer l'enregistrement).
 */
function cleanInput(input: XhsPostInput): XhsPostInput {
  const t = (v: unknown) => withoutInvisible(asText(v));
  const dish = input?.dish;
  return {
    ...input,
    id: input?.id ? asText(input.id) : null,
    establishmentId: asText(input?.establishmentId),
    label: t(input?.label),
    title: t(input?.title),
    body: t(input?.body),
    french: t(input?.french),
    hashtags: asTexts(input?.hashtags).map(withoutInvisible),
    mediaIds: asTexts(input?.mediaIds),
    day: asText(input?.day),
    time: asText(input?.time),
    dish: dish ? { ...dish, name: t(dish.name), zh: t(dish.zh) } : dish,
  };
}
/** Programme une publication (ou modifie une publication pas encore publiée) : prête, avec sa sonnerie. */
export async function saveXhsPost(ctx: AccessContext, raw: XhsPostInput, now = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  const input = cleanInput(raw);
  const e = await requireEstablishment(ctx, input.establishmentId, dbx);
  if (!isKind(input.kind)) throw new XiaohongshuError("Choisissez le sujet de la publication.");
  const ids = [...new Set(input.mediaIds)];
  if (!ids.every(isUuid)) throw new XiaohongshuError("Photo introuvable.", { code: "introuvable" });
  const at =
    /^\d{4}-\d{2}-\d{2}$/.test(input.day) && !Number.isNaN(Date.parse(input.day)) && isHHMM(input.time)
      ? parisInstant(input.day, input.time)
      : null;
  if (at && at.getTime() > now.getTime() + 366 * 86_400_000)
    throw new XiaohongshuError("Choisissez une date dans l'année qui vient.");
  const title = input.title.trim(),
    body = input.body.replaceAll("\r\n", "\n").trim(),
    hashtags = cleanTags(input.hashtags);
  const bad = firstBlocking(
    checkPost({ kind: input.kind, title, body, tags: hashtags, photos: ids.length, at, now, closedDays: [] }),
  );
  if (bad) throw new XiaohongshuError(`${bad.label}.`);
  if (ids.length > PHOTOS_MAX) throw new XiaohongshuError(`${PHOTOS_MAX} photos au plus.`);
  const found = await dbx
    .select({ id: M.id })
    .from(M)
    .where(
      and(
        eq(M.organizationId, ctx.organizationId),
        inArray(M.id, ids),
        isNull(M.archivedAt),
        ne(M.source, "produit"),
        inArray(M.mime, PHOTO_MIMES),
        or(isNull(M.establishmentId), eq(M.establishmentId, e.id)),
      ),
    );
  if (found.length !== ids.length)
    throw new XiaohongshuError("Une photo n'est plus dans Mes photos : choisissez-en une autre.", {
      code: "introuvable",
    });
  const label = input.label.trim().slice(0, 160) || "Publication";
  const zh = input.dish?.zh.trim() ?? "",
    key = input.dish ? dishKey(input.dish.name).slice(0, 120) : "";
  return dbx.transaction(async (tx) => {
    const profile = await loadProfile(ctx.organizationId, e.id, tx);
    const values = {
      kind: input.kind,
      label,
      title,
      body,
      french: input.french.trim().slice(0, 4000) || null,
      hashtags,
      mediaIds: ids,
      scheduledAt: at!,
      status: "prete",
      remindAt: profile.remindPublish ? at! : null,
      approvedBy: ctx.userId,
      updatedAt: now,
    };
    let id = input.id ?? null;
    let before: Row | null = null;
    if (id) {
      before = await loadPost(ctx, id, tx, true);
      if (before.establishmentId !== e.id) throw notFound();
      if (input.vue && input.vue !== versionXhs(before)) {
        // Même enregistrement renvoyé après une coupure de réseau : déjà fait.
        if (versionXhs({ ...values, scheduledAt: at! }) === versionXhs(before)) return id;
        throw new XiaohongshuError(CHANGE_AVANT_SAISIE, { code: "conflit" });
      }
      const done = await tx
        .update(P)
        .set(values)
        .where(and(eq(P.id, id), inArray(P.status, EDITABLE)))
        .returning({ id: P.id });
      if (!done.length) throw new XiaohongshuError("Cette publication ne peut plus être modifiée.");
    } else {
      // Réponse perdue par le réseau puis nouvel essai, ou double appui (appli MARKETING, tour 28) : même texte et mêmes
      // photos enregistrés depuis moins de 10 minutes, rien n'est ajouté (deux sonneries pour une publication).
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`xhs_post:${e.id}`}))`);
      const recent = await tx
        .select({ mediaIds: P.mediaIds })
        .from(P)
        .where(
          and(
            eq(P.organizationId, ctx.organizationId),
            eq(P.establishmentId, e.id),
            eq(P.title, title),
            eq(P.body, body),
            inArray(P.status, ["prete", "programmee", "publiee"]),
            gte(P.createdAt, sql`now() - interval '10 minutes'`),
          ),
        );
      if (recent.some((r) => r.mediaIds.join() === ids.join()))
        throw new XiaohongshuError("Cette publication est déjà prévue (enregistrée à l'instant) : rien n'est ajouté.");
      const [r] = await tx
        .insert(P)
        .values({ ...values, organizationId: ctx.organizationId, establishmentId: e.id, createdBy: ctx.userId })
        .returning({ id: P.id });
      id = r!.id;
    }
    if (key && /\p{Script=Han}/u.test(zh) && len(zh) <= 20 && profile.dishNames[key] !== zh) {
      // Ligne tenue avant la relecture (C12-054) : deux publications enregistrées en même temps gardent leurs deux noms.
      await tx
        .insert(F)
        .values({ establishmentId: e.id, organizationId: ctx.organizationId, updatedBy: ctx.userId })
        .onConflictDoNothing();
      const [cur] = await tx
        .select({ dishNames: F.dishNames })
        .from(F)
        .where(and(eq(F.establishmentId, e.id), eq(F.organizationId, ctx.organizationId)))
        .for("update");
      const dishNames = { ...cur?.dishNames, [key]: zh };
      if (cur && Object.keys(dishNames).length <= 500)
        await tx.update(F).set({ dishNames, updatedBy: ctx.userId, updatedAt: now }).where(eq(F.establishmentId, e.id));
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: before ? "xiaohongshu.post_update" : "xiaohongshu.post_create",
      entityType: "xiaohongshu_post",
      entityId: id,
      before: before
        ? { title: before.title, scheduledAt: before.scheduledAt.toISOString(), status: before.status }
        : null,
      after: { title, scheduledAt: at!.toISOString(), status: "prete", photos: ids.length },
    });
    return id;
  });
}

/** Change l'état d'une publication, seulement depuis un des états attendus (deux clics ne comptent qu'une fois). */
async function move(
  ctx: AccessContext,
  id: string,
  action: string,
  from: readonly XhsStatus[],
  change: (r: Row, profile: XhsProfile) => Partial<typeof P.$inferInsert>,
  now: Date,
  dbx: DB,
) {
  assertPermission(ctx, "marketing.manage");
  return dbx.transaction(async (tx) => {
    const r = await loadPost(ctx, id, tx, true);
    // Ligne tenue : l'état lu ici est encore le bon à l'écriture. Dire ce qui s'est passé, pas « a changé d'état ».
    if (!from.includes(r.status as XhsStatus)) throw new XiaohongshuError(dejaFait("publication", r.status));
    const profile = await loadProfile(ctx.organizationId, r.establishmentId, tx);
    const set = change(r, profile);
    await tx
      .update(P)
      .set({ ...set, updatedAt: now })
      .where(eq(P.id, r.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action,
      entityType: "xiaohongshu_post",
      entityId: r.id,
      before: { status: r.status },
      after: { status: set.status ?? r.status, remindAt: set.remindAt?.toISOString() ?? null },
    });
    return { ...r, remindComments: profile.remindComments };
  });
}
const needAccount = (p: XhsProfile) => {
  if (!p.linked) throw new XiaohongshuError("Reliez d'abord le compte Xiaohongshu (Réglages › Connexions).");
};

export const approveXhsPost = (
  ctx: AccessContext,
  id: string,
  now = new Date(),
  dbx: DB = defaultDb,
  vue?: string | null,
) =>
  move(
    ctx,
    id,
    "xiaohongshu.post_approve",
    ["a_valider"],
    (r, p) => {
      if (vue && vue !== versionXhs(r)) throw new XiaohongshuError(CHANGE_AVANT_VALIDATION, { code: "conflit" });
      if (r.scheduledAt.getTime() < now.getTime())
        throw new XiaohongshuError("L'heure prévue est passée : ouvrez la publication et choisissez une autre date.");
      return { status: "prete", approvedBy: ctx.userId, remindAt: p.remindPublish ? r.scheduledAt : null };
    },
    now,
    dbx,
  );

export const cancelXhsPost = (ctx: AccessContext, id: string, now = new Date(), dbx: DB = defaultDb) =>
  move(
    ctx,
    id,
    "xiaohongshu.post_cancel",
    ["a_valider", "prete", "programmee"],
    () => ({ status: "annulee", remindAt: null, commentsAt: null, commentsDue: false }),
    now,
    dbx,
  );

/** « Annuler » touché par erreur se rattrape pendant deux jours. */
const RESTORE_MS = 48 * 3_600_000;
const cancelledLately = (now: Date) =>
  and(
    eq(P.status, "annulee"),
    gte(P.updatedAt, new Date(now.getTime() - RESTORE_MS)),
    // Les propositions qu'ALTAIR écarte seul ont leur date passée depuis deux jours : elles ne reviennent pas ici.
    gte(P.scheduledAt, new Date(now.getTime() - 86_400_000)),
  );

/** Annulées depuis moins de deux jours (les dernières d'abord). */
export async function listXhsCancelled(
  ctx: AccessContext,
  establishmentId: string,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  return dbx
    .select()
    .from(P)
    .where(and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, e.id), cancelledLately(now)))
    .orderBy(desc(P.updatedAt))
    .limit(10);
}

/**
 * « Remettre » (appli MARKETING, tour 64) : une proposition d'ALTAIR annulée par erreur était perdue, la même origine
 * n'étant jamais préparée deux fois. Déjà validée par une personne, elle redevient à publier ; sinon elle attend sa validation.
 */
export async function restoreXhsPost(ctx: AccessContext, id: string, now = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  const p = await loadPost(ctx, id, dbx);
  const photos = await dbx
    .select({ id: M.id })
    .from(M)
    .where(and(eq(M.organizationId, ctx.organizationId), inArray(M.id, p.mediaIds), isNull(M.archivedAt)));
  if (photos.length !== new Set(p.mediaIds).size)
    throw new XiaohongshuError("Une photo n'est plus dans Mes photos : préparez une nouvelle publication.", {
      code: "introuvable",
    });
  return move(
    ctx,
    id,
    "xiaohongshu.post_restore",
    ["annulee"],
    (r, profile) => {
      const ahead = r.scheduledAt.getTime() > now.getTime();
      return r.approvedBy
        ? { status: "prete", remindAt: profile.remindPublish && ahead ? r.scheduledAt : null, commentsStep: 0 }
        : { status: "a_valider", remindAt: null, commentsStep: 0 };
    },
    now,
    dbx,
  );
}

/** « C'est publié » : la personne l'a publiée dans Xiaohongshu ; les rappels de commentaires commencent. */
export const markXhsPublished = (ctx: AccessContext, id: string, now = new Date(), dbx: DB = defaultDb) =>
  move(
    ctx,
    id,
    "xiaohongshu.post_published",
    ["prete", "programmee"],
    (r, p) => {
      needAccount(p);
      // Programmée sur le site officiel : elle est parue à l'heure prévue, et ses rappels courent déjà.
      const there = r.status === "programmee" && r.scheduledAt.getTime() <= now.getTime();
      return {
        status: "publiee",
        publishedAt: there ? r.scheduledAt : now,
        remindAt: null,
        ...(there ? {} : { commentsStep: 0, commentsDue: false, commentsAt: commentReminder(now, 0) }),
      };
    },
    now,
    dbx,
  );

/** « C'est programmé là-bas » : le site officiel la publiera à l'heure prévue ; ALTAIR ne sonne plus pour publier. */
export const markXhsScheduledThere = (ctx: AccessContext, id: string, now = new Date(), dbx: DB = defaultDb) =>
  move(
    ctx,
    id,
    "xiaohongshu.post_scheduled_there",
    ["prete"],
    (r, p) => {
      needAccount(p);
      if (r.scheduledAt.getTime() <= now.getTime())
        throw new XiaohongshuError("L'heure prévue est passée : touchez « C'est publié ».");
      return { status: "programmee", remindAt: null, commentsStep: 0, commentsAt: commentReminder(r.scheduledAt, 0) };
    },
    now,
    dbx,
  );

/**
 * « Pas encore publiée » (appli MARKETING, tour 33) : « C'est publié » touché trop tôt, ou le site officiel ne l'a pas fait
 * paraître. Elle redevient à publier, sans rappel de commentaires ; des chiffres déjà recopiés prouvent qu'elle est parue.
 */
export const reopenXhsPost = (ctx: AccessContext, id: string, now = new Date(), dbx: DB = defaultDb) =>
  move(
    ctx,
    id,
    "xiaohongshu.post_reopen",
    ["publiee", "programmee"],
    (r, p) => {
      if (r.statsAt)
        throw new XiaohongshuError("Des chiffres sont déjà recopiés pour cette publication : elle est bien parue.");
      return {
        status: "prete",
        publishedAt: null,
        remindAt: p.remindPublish && r.scheduledAt.getTime() > now.getTime() ? r.scheduledAt : null,
        commentsStep: 0,
        commentsAt: null,
        commentsDue: false,
      };
    },
    now,
    dbx,
  );

/** « Me le rappeler dans une heure ». */
export const snoozeXhsPost = (ctx: AccessContext, id: string, now = new Date(), dbx: DB = defaultDb) =>
  move(
    ctx,
    id,
    "xiaohongshu.post_snooze",
    ["prete"],
    () => ({ remindAt: new Date(now.getTime() + 3_600_000) }),
    now,
    dbx,
  );

export async function xhsCommentsSeen(ctx: AccessContext, id: string, now = new Date(), dbx: DB = defaultDb) {
  return move(
    ctx,
    id,
    "xiaohongshu.comments_seen",
    ["publiee", "programmee"],
    () => ({ commentsDue: false }),
    now,
    dbx,
  );
}

/** Publications dont les commentaires sont à regarder maintenant, les plus récentes d'abord : ce sont elles qui en reçoivent. */
export async function xhsCommentsToSee(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  return dbx
    .select()
    .from(P)
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        eq(P.establishmentId, e.id),
        eq(P.commentsDue, true),
        inArray(P.status, ["publiee", "programmee"]),
      ),
    )
    .orderBy(desc(P.scheduledAt))
    .limit(50);
}

/* ──────────────── Statistiques recopiées ──────────────── */

export async function saveXhsStats(
  ctx: AccessContext,
  id: string,
  raw: Partial<Record<Metric, string>>,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  const set: Partial<Record<Metric, number | null>> = {};
  for (const m of METRICS) {
    const v = parseCount(raw[m.code] ?? "");
    if (v === undefined) throw new XiaohongshuError(`${m.label} : écrivez un nombre entier, ou laissez vide.`);
    set[m.code] = v;
  }
  assertPermission(ctx, "marketing.manage");
  await dbx.transaction(async (tx) => {
    const r = await loadPost(ctx, id, tx, true);
    if (r.status !== "publiee") throw new XiaohongshuError("Cette publication n'est pas encore publiée.");
    await tx
      .update(P)
      .set({ ...set, statsAt: Object.values(set).some((v) => v !== null) ? now : null, updatedAt: now })
      .where(eq(P.id, r.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "xiaohongshu.stats",
      entityType: "xiaohongshu_post",
      entityId: r.id,
      before: { views: r.views, likes: r.likes, saves: r.saves, comments: r.comments },
      after: set,
    });
  });
}

/** Totaux des publications publiées sur la période ; un indicateur jamais recopié reste « Donnée manquante ». */
export function xhsFigures(
  rows: readonly Pick<Row, "id" | "publishedAt" | "statsAt" | Metric>[],
  period: { from: string; to: string },
  now: Date,
): Figure[] {
  const list = rows.filter(
    (r) => r.publishedAt && parisDay(r.publishedAt) >= period.from && parisDay(r.publishedAt) <= period.to,
  );
  return METRICS.map((m) => {
    const known = list.filter((r) => r[m.code] !== null);
    const last = known
      .map((r) => r.statsAt?.toISOString() ?? "")
      .sort()
      .at(-1);
    return {
      key: `xiaohongshu.${m.code}`,
      label: m.label,
      value: known.length ? known.reduce((a, r) => a + BigInt(r[m.code]!), 0n).toString() : null,
      unit: "count",
      status: known.length ? "real_unvalidated" : "missing",
      reliability: known.length ? "medium" : "none",
      formula: `Somme de « ${m.label} » recopiée pour chaque publication publiée`,
      sources: ["Chiffres recopiés à la main depuis l'application Xiaohongshu"],
      period,
      lastSyncAt: last || null,
      computedAt: now.toISOString(),
      validation: "not_applicable",
      evidence: known.map((r) => r.id),
      warnings: !list.length
        ? ["Aucune publication publiée sur la période."]
        : known.length && known.length < list.length
          ? [`Recopié pour ${pluriel(known.length, "publication")} sur ${list.length} : total partiel.`]
          : [],
      isDemo: false,
    } satisfies Figure;
  });
}

/* ──────────────── Photos au format 1080 × 1440 ──────────────── */

/** Photo recadrée au centre en 1080 × 1440 (3:4), JPEG ; null si illisible. */
export async function toXhsPhoto(data: Buffer): Promise<Buffer | null> {
  if (!imageLooksWhole(data)) return null;
  try {
    const { createCanvas } = await import("@napi-rs/canvas");
    const img = await loadImageSafe(data);
    const W = 1080,
      H = 1440;
    const k = Math.max(W / img.width, H / img.height);
    const w = img.width * k,
      h = img.height * k;
    const c = createCanvas(W, H),
      g = c.getContext("2d");
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, W, H);
    g.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
    return Buffer.from(await c.encode("jpeg", 90));
  } catch (e) {
    console.warn("[xiaohongshu] photo illisible", e);
    return null;
  }
}

export async function readXhsPhoto(ctx: AccessContext, id: string, n: number, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  const p = await loadPost(ctx, id, dbx);
  const media = Number.isInteger(n) && n >= 1 ? p.mediaIds[n - 1] : undefined;
  if (!media) return null;
  const [m] = await dbx
    .select({ data: M.data })
    .from(M)
    .where(and(eq(M.id, media), eq(M.organizationId, ctx.organizationId)));
  return m ? toXhsPhoto(m.data) : null;
}

/* ──────────────── Préparation automatique et rappels (planificateur) ──────────────── */

const O = schema.organizations;
/** Accès arrêté compris (C16-164) : une sonnerie sans destinataire serait notée comme faite. */
const running = and(eq(O.isDemo, false), moduleOuvert(O.id, "marketing"));

async function managers(organizationId: string, establishmentId: string, dbx: DB | Tx) {
  return (await membersWithAccess(dbx, organizationId, establishmentId))
    .filter((m) => m.access && hasPermission(m.subject, "marketing.manage"))
    .map((m) => m.id);
}

/**
 * Une passe : pour chaque établissement relié, prépare les publications « à valider » de ses sources cochées. Rien ne part :
 * une personne valide, puis publie. Une même origine n'est jamais préparée deux fois, même annulée.
 */
export async function prepareXhsPosts(now = new Date(), dbx: DB = defaultDb): Promise<number> {
  const list = await dbx
    .select({ f: F, name: E.name })
    .from(F)
    .innerJoin(O, eq(O.id, F.organizationId))
    .innerJoin(E, eq(E.id, F.establishmentId))
    .where(
      and(
        running,
        isNotNull(F.accountKey),
        or(eq(F.autoPhotos, true), eq(F.autoClosures, true), eq(F.autoMenus, true), eq(F.autoInstagram, true)),
      ),
    );
  // Une proposition jamais validée, dont la date est passée depuis deux jours, est écartée : avant l'annonce, qui compte ce qui reste.
  await dbx
    .update(P)
    .set({ status: "annulee", updatedAt: now })
    .where(
      and(
        eq(P.status, "a_valider"),
        ne(P.source, "manuel"),
        lt(P.scheduledAt, new Date(now.getTime() - 2 * 86_400_000)),
      ),
    );
  let total = 0;
  for (const { f, name } of list) {
    try {
      // Avec leur annonce (C16-233) : une panne entre les deux laissait des publications à valider que personne ne voyait, et
      // la passe suivante, sans rien de neuf à préparer, n'en disait rien.
      total += await dbx.transaction(async (t) => {
        const tx = t as unknown as DB;
        const { n, held } = await prepareFor(f, now, tx);
        if (n) await annoncer(f, name, f.autoReady && !held, tx);
        return n;
      });
    } catch (e) {
      console.error("[xiaohongshu] préparation", f.establishmentId, e);
    }
  }
  return total;
}

/** Compte tout ce qui attend dans cet état ; le planificateur règle l'annonce précédente, encore non lue (C16-210). */
async function annoncer(f: typeof F.$inferSelect, name: string, ready: boolean, dbx: DB) {
  const n = await dbx.$count(
    P,
    and(
      eq(P.organizationId, f.organizationId),
      eq(P.establishmentId, f.establishmentId),
      eq(P.status, ready ? "prete" : "a_valider"),
    ),
  );
  if (!n) return;
  await notify(dbx, f.organizationId, await managers(f.organizationId, f.establishmentId, dbx), {
    kind: "xiaohongshu_a_valider",
    title: `${n} publication${n > 1 ? "s" : ""} Xiaohongshu ${ready ? (n > 1 ? "prêtes" : "prête") : "à valider"}`,
    body: ready
      ? `${name} : le téléphone sonnera à l'heure de publier.`
      : `${name} : relisez, puis validez ou annulez.`,
    href: `/xiaohongshu?e=${f.establishmentId}`,
  });
}

async function prepareFor(f: typeof F.$inferSelect, now: Date, dbx: DB): Promise<{ n: number; held: number }> {
  const org = f.organizationId,
    est = f.establishmentId,
    today = parisDay(now);
  const profile: XhsProfile = { ...DEFAULTS, ...f, linked: true };
  const facts = await loadFacts(org, est, profile, now, dbx);
  const open = (d: string) => !facts.closedDays.includes(d);
  const taken = new Set(
    (
      await dbx
        .select({ at: P.scheduledAt })
        .from(P)
        .where(
          and(eq(P.organizationId, org), eq(P.establishmentId, est), ne(P.status, "annulee"), gte(P.scheduledAt, now)),
        )
    ).map((x) => parisDay(x.at)),
  );
  /** Premier jour ouvert sans publication, à partir de demain (14 jours au plus). */
  const freeDay = (last?: string) => {
    for (let i = 1; i <= 14; i++) {
      const d = addDaysIso(today, i);
      if (last && d > last) return null;
      if (open(d) && !taken.has(d)) return d;
    }
    return null;
  };
  const queue = await photoQueue(org, est, PHOTO_LIBRARY_MAX, dbx);
  const drinks = await menuDrinks(org, dbx);
  // Publications déjà préparées : le texte tourne d'une à l'autre (C04-227).
  const told = await dbx.$count(P, and(eq(P.organizationId, org), eq(P.establishmentId, est), ne(P.source, "manuel")));
  // Photo d'un verre : jamais pour illustrer une fermeture ou un menu.
  const fallback = (queue.find((q) => !mentionsAlcohol(q.title, drinks)) ?? queue[0])?.id ?? null;
  let n = 0,
    held = 0;
  const add = async (source: string, key: string, subject: Subject, media: string[], day: string, time: string) => {
    if (!media.length) return false;
    const t = propose(subject, facts, told + n);
    // Un texte proposé qui ne passe pas le contrôle (adresse inhabituelle…) n'est pas préparé seul.
    const at = parisInstant(day, time);
    if (
      firstBlocking(
        checkPost({
          kind: subject.kind,
          title: t.title,
          body: t.body,
          tags: t.selected,
          photos: media.length,
          at,
          now,
          closedDays: [],
        }),
      )
    )
      return false;
    // Alcool dans le texte ou la photo : une personne relit avant la sonnerie (C04-217).
    const ready =
      f.autoReady &&
      !mentionsAlcohol(t.fr, drinks) &&
      !media.some((id) => mentionsAlcohol(queue.find((q) => q.id === id)?.title, drinks));
    const done = await dbx.transaction(async (tx) => {
      const [r] = await tx
        .insert(P)
        .values({
          organizationId: org,
          establishmentId: est,
          kind: subject.kind,
          source,
          sourceKey: key,
          label: t.label.slice(0, 160),
          title: t.title,
          body: t.body,
          french: t.fr,
          hashtags: t.selected,
          mediaIds: media.slice(0, PHOTOS_MAX),
          scheduledAt: at,
          status: ready ? "prete" : "a_valider",
          remindAt: ready ? at : null,
        })
        .onConflictDoNothing()
        .returning({ id: P.id });
      if (!r) return false;
      await writeAudit(tx, {
        organizationId: org,
        userId: null,
        action: "xiaohongshu.post_auto",
        entityType: "xiaohongshu_post",
        entityId: r.id,
        after: { source, sourceKey: key, scheduledAt: at.toISOString(), ready },
      });
      return true;
    });
    if (done) {
      n++;
      if (f.autoReady && !ready) held++;
      taken.add(day);
    }
    return done;
  };
  const known = new Set(
    (
      await dbx
        .select({ s: P.source, k: P.sourceKey })
        .from(P)
        .where(and(eq(P.organizationId, org), eq(P.establishmentId, est), isNotNull(P.sourceKey)))
    ).map((x) => `${x.s}|${x.k}`),
  );

  if (f.autoClosures && fallback) {
    // Fermetures des 14 prochains jours, jours qui se suivent réunis ; annoncées 3 jours avant, au plus tôt demain à 11 h.
    const near = facts.closedDays.filter((d) => d > today);
    for (let i = 0; i < near.length; i++) {
      const from = near[i]!;
      let to = from;
      while (near[i + 1] === addDaysIso(to, 1)) to = near[++i]!;
      if (from > addDaysIso(today, 14) || known.has(`fermeture|${from}`)) continue;
      const wanted = addDaysIso(from, -3),
        day = wanted > today ? wanted : addDaysIso(today, 1);
      if (day >= from) continue;
      await add("fermeture", from, { kind: "fermeture", from, to }, [fallback], day, "11:00");
    }
  }
  if (f.autoMenus && f.autoSince && fallback) {
    for (const m of await activeMenus(org, est, today, dbx)) {
      if (m.createdAt < f.autoSince || known.has(`menu|${m.id}`)) continue;
      // Un menu réservé aux groupes n'est pas une offre pour tout le monde.
      if (m.category === "groupe" || (m.minGuests ?? 1) > 2) continue;
      // Menu de Noël saisi en octobre : annoncé dans la semaine qui précède, pas deux mois trop tôt.
      if (m.availableFrom && m.availableFrom > addDaysIso(today, 7)) continue;
      const day = freeDay(m.availableTo ?? undefined);
      const own = queue.find((q) => q.recipeId && m.recipeIds.includes(q.recipeId));
      if (day) await add("menu", m.id, menuSubject(m), [own?.id ?? fallback], day, "11:00");
    }
  }
  const dishes = new Map(
    (
      await dbx
        .select({ id: R.id, name: R.name, price: R.sellingPriceTtc })
        .from(R)
        .where(and(eq(R.organizationId, org), isNull(R.archivedAt)))
    ).map((d) => [d.id, d]),
  );
  /** Sujet d'une photo : sa fiche technique, ou un plat reconnu dans son titre ; sinon le restaurant. */
  const subjectOf = (p: { title: string; recipeId: string | null }): Subject => {
    const byId = p.recipeId ? dishes.get(p.recipeId) : undefined;
    const title = photoSubject(p.title);
    const dish = byId ?? (title ? [...dishes.values()].find((d) => dishKey(d.name) === dishKey(title)) : undefined);
    const dishName = dish?.name ?? title;
    const zh = dishName ? dishInChinese(dishName, f.dishNames) : null;
    return dishName && zh ? { kind: "plat", name: dishName, zh, price: dish?.price ?? null } : { kind: "ambiance" };
  };
  if (f.autoInstagram && f.autoSince) {
    const S = schema.socialPosts;
    const recent = await dbx
      .select({ id: S.id, mediaIds: S.mediaIds })
      .from(S)
      .where(
        and(
          eq(S.organizationId, org),
          eq(S.establishmentId, est),
          inArray(S.status, ["publie", "partiel"]),
          inArray(S.kind, ["post", "carrousel"]),
          sql`'instagram' = ANY(${S.networks})`,
          // Retirée d'Instagram depuis : elle ne repart pas sur Xiaohongshu (C04-368).
          stillOnInstagram,
          gte(S.publishedAt, f.autoSince),
          gte(S.publishedAt, new Date(now.getTime() - 7 * 86_400_000)),
        ),
      )
      .orderBy(asc(S.publishedAt))
      .limit(200);
    for (const s of recent) {
      const first = queue.find((q) => q.id === s.mediaIds[0]);
      if (!first || known.has(`instagram|${s.id}`)) continue;
      const day = freeDay();
      const media = s.mediaIds.filter((id) => queue.some((q) => q.id === id));
      if (day) await add("instagram", s.id, subjectOf(first), media, day, f.autoTime);
    }
  }
  if (f.autoPhotos) {
    const day = [1, 2, 3, 4].map((i) => addDaysIso(today, i)).find((d) => f.autoWeekdays.includes(isoWeekday(d)));
    if (day && open(day) && !taken.has(day) && !known.has(`photo|${day}`)) {
      // Relu après les autres sources : une photo qu'elles viennent de prendre n'est plus « jamais utilisée ».
      // Déjà proposée puis écartée, ou jamais validée : la suivante. Une photo de vin, qui attend toujours une personne,
      // revenait à chaque créneau et plus aucune autre ne partait (C04-232).
      const photo = await freshPhoto(org, est, dbx);
      if (photo) await add("photo", day, subjectOf(photo), [photo.id], day, f.autoTime);
    }
  }
  return { n, held };
}

const MENU_GONE = "Le menu annoncé n'est plus proposé.";
const PRICE_CHANGED =
  "Le prix ou les dates ont changé depuis la préparation : choisissez de nouveau le sujet pour refaire le texte.";
const PLACE_CHANGED =
  "L'adresse ou les horaires ont changé depuis la préparation : choisissez de nouveau le sujet pour refaire le texte.";

/**
 * Prix, dates du menu, adresse et horaires écrits en chinois, comparés à ceux du moment (tour 190). Personne ne voyait qu'un
 * prix changé dans les fiches partait encore à l'ancien. Un plat introuvable ou une information absente ne retient rien.
 */
async function factsChanged(
  p: { org: string; est: string; source: string; sourceKey: string | null; label: string; body: string },
  today: string,
  facts: () => Promise<XhsFacts>,
  dbx: DB,
): Promise<string | null> {
  if (p.source === "menu") {
    const N = schema.setMenus;
    if (!p.sourceKey || !isUuid(p.sourceKey)) return null;
    const [m] = await dbx
      .select()
      .from(N)
      .where(and(eq(N.id, p.sourceKey), eq(N.organizationId, p.org), eq(N.establishmentId, p.est)));
    if (!m?.active || (m.availableTo && m.availableTo < today)) return MENU_GONE;
    const neuf = propose(menuSubject(m), await facts()).body;
    if (["价格", "供应日期"].some((w) => factLine(p.body, w) !== factLine(neuf, w))) return PRICE_CHANGED;
  } else {
    const price = factLine(p.body, "价格");
    if (price) {
      const same = (
        await dbx
          .select({ name: R.name, price: R.sellingPriceTtc })
          .from(R)
          .where(and(eq(R.organizationId, p.org), isNull(R.archivedAt)))
      ).filter((d) => dishKey(d.name.slice(0, 160)) === dishKey(p.label));
      if (same.length && !same.some((d) => d.price && price === `价格：${euros(d.price, "zh")}`)) return PRICE_CHANGED;
    }
  }
  const lines = [factLine(p.body, "地址"), factLine(p.body, "营业时间")];
  if (!lines.some(Boolean)) return null;
  const f = await facts();
  const [address, hours] = lines;
  return (address && f.address && address !== `地址：${f.address}`) ||
    (hours && f.hoursZh && hours !== `营业时间：${f.hoursZh}`)
    ? PLACE_CHANGED
    : null;
}

const CLOSED_TODAY = "Le restaurant est fermé aujourd'hui.";
const GONE_FROM_INSTAGRAM = "La publication d'origine a été retirée d'Instagram.";
/** Publication toujours visible sur Instagram, d'après la dernière lecture des statistiques (`refreshSocialStats`). */
const stillOnInstagram = sql`${schema.socialPosts.external} -> 'instagram' ->> 'retiree' IS NULL`;

/** Prête sans que personne l'ait relue : le calendrier ou les photos ont-ils changé depuis (C04-211, C04-216) ? Le texte est en chinois, l'erreur ne se voit pas. */
async function changedSince(
  p: {
    org: string;
    est: string;
    source: string;
    sourceKey: string | null;
    approvedBy: string | null;
    mediaIds: string[];
    label: string;
    body: string;
  },
  now: Date,
  dbx: DB,
  /** Adresse et horaires du moment, lus une seule fois pour toute une liste. */
  facts: () => Promise<XhsFacts> = async () => loadFacts(p.org, p.est, await loadProfile(p.org, p.est, dbx), now, dbx),
): Promise<string | null> {
  if (p.source === "manuel" || p.approvedBy) return null;
  if (await photoRemoved(p.org, p.mediaIds, dbx)) return PHOTO_REMOVED;
  const today = parisDay(now);
  const closed = await closedDays(p.org, p.est, today, addDaysIso(today, 30), dbx);
  if (p.source === "fermeture") {
    const from = p.sourceKey;
    if (!from || from < today) return null;
    // Congés allongés, raccourcis ou avancés depuis : les dates du texte chinois sont fausses (C04-372).
    const around = new Set(await closedDays(p.org, p.est, addDaysIso(from, -1), addDaysIso(from, 90), dbx));
    if (!around.has(from)) return "La fermeture annoncée n'est plus dans le calendrier.";
    let to = from;
    while (around.has(addDaysIso(to, 1))) to = addDaysIso(to, 1);
    const same = !around.has(addDaysIso(from, -1)) && p.body.includes(`${closureDates(from, to)}我们`);
    return same ? null : "Les dates de fermeture ont changé depuis la préparation.";
  }
  if (await dishRetired(p.org, p.mediaIds, dbx)) return DISH_RETIRED;
  if (p.source === "instagram" && p.sourceKey && isUuid(p.sourceKey)) {
    const S = schema.socialPosts;
    const [from] = await dbx
      .select({ kept: sql<boolean>`${stillOnInstagram}` })
      .from(S)
      .where(and(eq(S.organizationId, p.org), eq(S.id, p.sourceKey)));
    if (from && !from.kept) return GONE_FROM_INSTAGRAM;
  }
  if (closed.includes(today)) return CLOSED_TODAY;
  return factsChanged(p, today, facts, dbx);
}

/**
 * Points à relire de la liste, à côté de « Valider » et « Publier » : ce qui retiendrait la sonnerie, et un jour noté fermé
 * même pour une publication écrite ou validée par une personne (C04-373). Le texte est en chinois, l'erreur ne se voit pas.
 */
export async function xhsWarnings(
  ctx: AccessContext,
  establishmentId: string,
  posts: readonly (typeof P.$inferSelect)[],
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<Map<string, string>> {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const out = new Map<string, string>();
  const open = posts.filter((p) => p.establishmentId === e.id && (p.status === "a_valider" || p.status === "prete"));
  if (!open.length) return out;
  /** Heure passée : elle paraîtrait aujourd'hui. */
  const when = (p: { scheduledAt: Date }) => (p.scheduledAt > now ? p.scheduledAt : now);
  const last = open.reduce((max, p) => (when(p) > max ? when(p) : max), now);
  const shut = new Set(await closedDays(ctx.organizationId, e.id, parisDay(now), parisDay(last), dbx));
  let lus: Promise<XhsFacts> | undefined;
  const facts = () =>
    (lus ??= loadProfile(ctx.organizationId, e.id, dbx).then((f) => loadFacts(ctx.organizationId, e.id, f, now, dbx)));
  for (const p of open) {
    const why = await changedSince({ ...p, org: ctx.organizationId, est: e.id }, when(p), dbx, facts);
    if (why && why !== CLOSED_TODAY) out.set(p.id, why);
    else if (p.kind !== "fermeture" && shut.has(parisDay(when(p))))
      out.set(p.id, p.scheduledAt > now ? CLOSED_THAT_DAY : CLOSED_TODAY);
  }
  return out;
}

/** Sonneries dues : « C'est l'heure de publier » et « Regardez les commentaires ». Chacune ne sonne qu'une fois. */
export async function runXhsReminders(now = new Date(), dbx: DB = defaultDb): Promise<number> {
  const cols = {
    id: P.id,
    org: P.organizationId,
    est: P.establishmentId,
    label: P.label,
    status: P.status,
    step: P.commentsStep,
    at: P.scheduledAt,
    remindAt: P.remindAt,
    publishedAt: P.publishedAt,
    source: P.source,
    sourceKey: P.sourceKey,
    approvedBy: P.approvedBy,
    mediaIds: P.mediaIds,
    body: P.body,
    name: E.name,
    remindPublish: F.remindPublish,
    remindComments: F.remindComments,
  };
  const base = () =>
    dbx
      .select(cols)
      .from(P)
      .innerJoin(O, eq(O.id, P.organizationId))
      .innerJoin(E, eq(E.id, P.establishmentId))
      .leftJoin(F, eq(F.establishmentId, P.establishmentId));
  const [toPublish, toRead] = await Promise.all([
    base()
      .where(and(running, eq(P.status, "prete"), isNotNull(P.remindAt), lte(P.remindAt, now)))
      .orderBy(asc(P.remindAt))
      .limit(200),
    base()
      .where(
        and(running, inArray(P.status, ["publiee", "programmee"]), isNotNull(P.commentsAt), lte(P.commentsAt, now)),
      )
      .orderBy(asc(P.commentsAt))
      .limit(200),
  ]);
  let sent = 0;
  for (const p of toPublish) {
    try {
      const why = await changedSince(p, now, dbx);
      await dbx.transaction(async (tx) => {
        const [mine] = await tx
          .update(P)
          .set({ remindAt: null, ...(why ? { status: "a_valider", updatedAt: now } : {}) })
          .where(and(eq(P.id, p.id), eq(P.status, "prete"), lte(P.remindAt, now)))
          .returning({ id: P.id });
        if (!mine) return;
        if (why) {
          await writeAudit(tx, {
            organizationId: p.org,
            userId: null,
            action: "xiaohongshu.post_held",
            entityType: "xiaohongshu_post",
            entityId: p.id,
            after: {
              status: "a_valider",
              reason:
                why === PHOTO_REMOVED
                  ? "photo"
                  : why === DISH_RETIRED
                    ? "dish"
                    : why === GONE_FROM_INSTAGRAM
                      ? "instagram"
                      : [MENU_GONE, PRICE_CHANGED, PLACE_CHANGED].includes(why)
                        ? "facts"
                        : "calendar",
            },
          });
          await notify(tx, p.org, await managers(p.org, p.est, tx), {
            kind: "xiaohongshu_a_valider",
            title: "Ne publiez pas encore sur Xiaohongshu",
            body: `${p.name} : ${p.label}. ${why}`,
            href: `/xiaohongshu?e=${p.est}`,
          });
          sent++;
          return;
        }
        // Rappels coupés : ceux de l'heure prévue se taisent, pas celui demandé par « Me le rappeler dans une heure ».
        if (p.remindPublish === false && p.remindAt?.getTime() === p.at.getTime()) return;
        await notify(tx, p.org, await managers(p.org, p.est, tx), {
          kind: "xiaohongshu_publier",
          title: "C'est l'heure de publier",
          body: `Xiaohongshu, ${p.name} : ${p.label}. Tout est prêt.`,
          href: `/xiaohongshu/publier/${p.id}`,
        });
        sent++;
      });
    } catch (e) {
      console.error("[xiaohongshu] rappel de publication", p.id, e);
    }
  }
  for (const p of toRead) {
    try {
      const next = commentReminder(p.publishedAt ?? p.at, p.step + 1);
      await dbx.transaction(async (tx) => {
        const [mine] = await tx
          .update(P)
          .set({ commentsAt: next, commentsStep: p.step + 1, commentsDue: true })
          .where(and(eq(P.id, p.id), eq(P.commentsStep, p.step), lte(P.commentsAt, now)))
          .returning({ id: P.id });
        if (!mine || p.remindComments === false) return;
        await notify(tx, p.org, await managers(p.org, p.est, tx), {
          kind: "xiaohongshu_commentaires",
          title: "Regardez les commentaires Xiaohongshu",
          body:
            p.status === "programmee"
              ? `${p.name} : ${p.label}. Vérifiez aussi qu'elle est bien parue.`
              : `${p.name} : ${p.label}. Collez une question, ALTAIR prépare la réponse.`,
          href: `/xiaohongshu/commentaires?e=${p.est}`,
        });
        sent++;
      });
    } catch (e) {
      console.error("[xiaohongshu] rappel des commentaires", p.id, e);
    }
  }
  return sent;
}
