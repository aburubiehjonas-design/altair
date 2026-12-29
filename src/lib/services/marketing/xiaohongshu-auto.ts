/** Xiaohongshu : publications préparées toutes seules, avertissements et rappels. AUCUN appel à Xiaohongshu. */
import { chacun } from "@/lib/ops/chacun";
import { PHOTO_LIBRARY_MAX } from "@/lib/social/photo-order";
import { and, eq, isNotNull, or, ne, lt, gte, isNull, inArray, sql, asc, lte } from "drizzle-orm";
import { schema, type DB, db as defaultDb } from "@/lib/db/pool";
import { hasPermission, type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { moduleOuvert } from "@/lib/services/core/access";
import { requireEstablishment } from "@/lib/services/core/scope";
import { mentionsAlcohol } from "@/lib/marketing/alcohol";
import {
  menuDrinks,
  photoRemoved,
  PHOTO_REMOVED,
  closedDays,
  dishRetired,
  DISH_RETIRED,
  LISTING_CLOSED,
  listingClosed,
  namesAnotherPlace,
} from "@/lib/services/marketing/post-facts";
import { writeAudit } from "@/lib/services/core/audit";
import { notify } from "@/lib/services/core/feedback";
import { membersWithAccess } from "@/lib/services/marketing/reputation-policy";
import { parisDay, addDaysIso, parisInstant } from "@/lib/social/rules";
import { photoSubject, isoWeekday } from "@/lib/google-posts/rules";
import { CLOSED_THAT_DAY } from "@/lib/services/marketing/social-insights";
import { dishKey, dishInChinese } from "@/lib/xiaohongshu/dishes";
import {
  type Subject,
  propose,
  firstBlocking,
  checkPost,
  PHOTOS_MAX,
  closureDates,
  commentReminder,
  euros,
  factLine,
  type XhsFacts,
} from "@/lib/xiaohongshu/rules";
import {
  type Tx,
  F,
  E,
  P,
  type XhsProfile,
  DEFAULTS,
  loadFacts,
  loadProfile,
  photoQueue,
  activeMenus,
  menuSubject,
  R,
  freshPhoto,
  isUuid,
} from "@/lib/services/marketing/xiaohongshu-commun";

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
  const suite = chacun("préparation Xiaohongshu");
  for (const { f, name } of list)
    await suite.essayer(`établissement ${f.establishmentId}`, async () => {
      // Avec leur annonce (C16-233) : une panne entre les deux laissait des publications à valider que personne ne voyait, et
      // la passe suivante, sans rien de neuf à préparer, n'en disait rien.
      total += await dbx.transaction(async (t) => {
        const tx = t as unknown as DB;
        const { n, held } = await prepareFor(f, now, tx);
        if (n) await annoncer(f, name, f.autoReady && !held, tx);
        return n;
      });
    });
  suite.conclure();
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
  // Fiche Google marquée fermée : aucun jour ne se prête à une invitation à venir (C21-282).
  const shut = !!(await listingClosed(org, est, dbx));
  const open = (d: string) => !shut && !facts.closedDays.includes(d);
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
  const elsewhere = await namesAnotherPlace(org, est, dbx);
  const queue = (await photoQueue(org, est, PHOTO_LIBRARY_MAX, dbx)).filter((q) => !elsewhere(q.title));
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
  const shut = await listingClosed(p.org, p.est, dbx);
  if (shut === "definitif" || (shut && p.source !== "fermeture")) return LISTING_CLOSED;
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
  const suite = chacun("rappels Xiaohongshu");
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
                      : why === LISTING_CLOSED
                        ? "listing"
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
      suite.rater(`rappel de publication ${p.id}`, e);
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
      suite.rater(`rappel des commentaires ${p.id}`, e);
    }
  }
  suite.conclure();
  return sent;
}
