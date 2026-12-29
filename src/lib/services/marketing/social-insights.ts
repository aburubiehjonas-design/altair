/**
 * Réseaux sociaux (v0.164) : meilleurs horaires, idées de contenu et anti-répétition, calculés seuls à partir des
 * données d'ALTAIR (statistiques Meta des publications, ventes horodatées, fiches techniques et leurs photos, avis,
 * médiathèque, moments de l'année). Aucune clé d'IA, aucune saisie.
 * Droits : marketing.view ; filtrage organization_id ; établissement vérifié.
 */
import { alerteDatePassee } from "@/lib/social/date-passee";
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { houseDrinks, mentionsAlcohol } from "@/lib/marketing/alcohol";
import {
  anonymizeReviewExcerpt,
  isPeriod,
  isShowableReview,
  momentOnRestDay,
  seasonalMoments,
} from "@/lib/google-posts/rules";
import { addDaysIso, parisDay, parisInstant, parisTime } from "@/lib/social/rules";
import {
  bestPostingTimes,
  ideaCaption,
  repeatKey,
  repetitionWarnings,
  spokenText,
  subjectIn,
  type BestTime,
  type PlannedPost,
} from "@/lib/social/insights";
import { encoreVisible } from "@/lib/services/marketing/deja-annonce";
import { recipePhotos } from "@/lib/services/marketing/media";
import { closedDays, usualOpening } from "@/lib/services/marketing/post-facts";
import { announcesClosure, momentIn, reviewIn } from "@/lib/social/deja-dit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { pluriel } from "@/lib/format/pluriel";

const P = schema.socialPosts,
  V = schema.studioVisuals,
  S = schema.socialSettings;
const weekdayOf = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();

/**
 * Ventes lues pour les horaires conseillés (90 jours) et les plats les plus vendus (30 jours) : gardées tant qu'aucune vente du
 * restaurant n'a changé sur la période. Relire des dizaines de milliers de lignes prenait la moitié de la page (C10-142).
 */
const TICKETS = new LectureGardee<Awaited<ReturnType<typeof readTickets>>>((v) => v.length);
const SELLERS = new LectureGardee<Awaited<ReturnType<typeof readSellers>>>((v) => v.length);
const salesPrint = (org: string, est: string, from: string, to: string) => () =>
  empreinteDe(defaultDb, [{ suivie: "sales_entries", org, scopes: [est], jours: { from, to } }]);

/** Nombre de tickets par jour de semaine et par heure, 90 jours. Ne vérifie aucun droit. */
export function ticketsByHourUnchecked(org: string, est: string, today: string, dbx: DB) {
  const read = () => readTickets(org, est, today, dbx);
  // Dans une transaction, un changement annulé ensuite resterait en mémoire : lecture directe.
  if (dbx !== defaultDb) return read();
  return TICKETS.lire(`${org}|${est}|${today}`, salesPrint(org, est, addDaysIso(today, -90), today), read);
}

/** Trente produits les plus vendus, 30 jours. Ne vérifie aucun droit. */
export function bestSellersUnchecked(org: string, est: string, today: string, dbx: DB) {
  const read = () => readSellers(org, est, today, dbx);
  if (dbx !== defaultDb) return read();
  return SELLERS.lire(`${org}|${est}|${today}`, salesPrint(org, est, addDaysIso(today, -30), today), read);
}

async function readTickets(organizationId: string, establishmentId: string, today: string, dbx: DB) {
  const E = schema.salesEntries;
  // Chaque ticket gardé une fois, puis compté par jour de semaine et par heure : « count(distinct …) » triait toutes les
  // lignes de vente sous forme de texte (C10-068).
  const tickets = dbx
    .selectDistinct({
      day: E.businessDate,
      hour: sql<number>`extract(hour from ${E.soldTime})::int`.as("heure"),
      ref: sql<string>`coalesce(${E.ticketRef}, ${E.id}::text)`.as("ticket"),
    })
    .from(E)
    .where(
      and(
        eq(E.organizationId, organizationId),
        eq(E.establishmentId, establishmentId),
        sql`${E.soldTime} IS NOT NULL`,
        gte(E.businessDate, addDaysIso(today, -90)),
        lte(E.businessDate, today),
      ),
    )
    .as("tickets");
  return dbx
    .select({
      dow: sql<number>`extract(dow from ${tickets.day})::int`,
      hour: tickets.hour,
      tickets: sql<number>`count(*)::int`,
    })
    .from(tickets)
    .groupBy(sql`1`, sql`2`);
}

async function readSellers(organizationId: string, establishmentId: string, today: string, dbx: DB) {
  const E = schema.salesEntries;
  return dbx
    .select({ product: E.product, qty: sql<string>`sum(coalesce(${E.quantity}, 1))` })
    .from(E)
    .where(
      and(
        eq(E.organizationId, organizationId),
        eq(E.establishmentId, establishmentId),
        sql`${E.product} IS NOT NULL`,
        gte(E.businessDate, addDaysIso(today, -30)),
        lte(E.businessDate, today),
      ),
    )
    .groupBy(E.product)
    .orderBy(desc(sql`sum(coalesce(${E.quantity}, 1))`), asc(E.product))
    .limit(30);
}

/** Horaires conseillés d'un établissement. Ne vérifie aucun droit : appelé par le planificateur ou après vérification. */
export async function bestTimesUnchecked(
  organizationId: string,
  establishmentId: string,
  now: Date,
  dbx: DB = defaultDb,
): Promise<BestTime[]> {
  const today = parisDay(now);
  const posts = await dbx
    .select({ publishedAt: P.publishedAt, stats: P.stats })
    .from(P)
    .where(
      and(
        eq(P.organizationId, organizationId),
        eq(P.establishmentId, establishmentId),
        inArray(P.status, ["publie", "partiel"]),
        gte(P.publishedAt, new Date(now.getTime() - 180 * 86_400_000)),
      ),
    );
  const postStats = posts
    .filter((p) => p.publishedAt)
    .map((p) => {
      let reach: number | null = null,
        interactions: number | null = null;
      for (const net of Object.values(p.stats ?? {})) {
        if (net.reach) reach = (reach ?? 0) + Number.parseInt(net.reach, 10);
        for (const k of ["likes", "comments", "shares", "saved"])
          if (net[k]) interactions = (interactions ?? 0) + Number.parseInt(net[k]!, 10);
      }
      const d = parisDay(p.publishedAt!);
      return { weekday: weekdayOf(d), hour: Number(parisTime(p.publishedAt!).slice(0, 2)), reach, interactions };
    });
  const rows = await ticketsByHourUnchecked(organizationId, establishmentId, today, dbx);
  return bestPostingTimes({
    posts: postStats,
    tickets: rows.map((r) => ({ weekday: r.dow, hour: r.hour, tickets: r.tickets })),
  });
}

export const CLOSED_THAT_DAY = "Le restaurant est noté fermé ce jour-là.";

export interface ContentIdea {
  key: string;
  kind: "plat" | "nouveau" | "moment" | "avis" | "photos" | "rythme";
  title: string;
  detail: string;
  href: string | null;
  /** Texte proposé dans « Programmer » (à relire) ; null : la légende reste à écrire. */
  caption: string | null;
  /** Photo proposée (celle de la fiche technique du plat). */
  mediaId: string | null;
}

/** Clé d'anti-répétition d'une publication : titre du visuel (le plat, l'événement), première photo ou origine automatique. */
const keyOf = (p: { visualTitle: string | null; source: string; sourceKey: string | null; mediaIds: string[] }) =>
  p.visualTitle
    ? repeatKey(p.visualTitle.replace(/\s*\(copie( \d+)?\)$/, ""))
    : p.mediaIds[0]
      ? `photo:${p.mediaIds[0]}`
      : p.sourceKey
        ? `${p.source}:${p.sourceKey}`
        : null;

/** Publications d'une fenêtre, avec leur clé de répétition (pour les avertissements et les idées). Sans contrôle de droit. */
async function plannedUnchecked(organizationId: string, establishmentIds: string[], from: string, to: string, dbx: DB) {
  if (!establishmentIds.length) return [];
  const rows = await dbx
    .select({
      id: P.id,
      establishmentId: P.establishmentId,
      scheduledAt: P.scheduledAt,
      status: P.status,
      source: P.source,
      sourceKey: P.sourceKey,
      mediaIds: P.mediaIds,
      caption: P.caption,
      visible: encoreVisible,
      visualTitle: V.title,
    })
    .from(P)
    .leftJoin(V, eq(V.id, P.visualId))
    .where(
      and(
        eq(P.organizationId, organizationId),
        inArray(P.establishmentId, establishmentIds),
        gte(P.scheduledAt, parisInstant(from, "00:00")),
        lte(P.scheduledAt, parisInstant(addDaysIso(to, 1), "00:00")),
      ),
    );
  return rows.map((r) => ({
    id: r.id,
    establishmentId: r.establishmentId,
    day: parisDay(r.scheduledAt),
    status: r.status,
    key: keyOf(r),
    caption: r.caption,
    source: r.source,
    visible: r.visible,
  }));
}

/**
 * Parue ou encore à paraître. Un échec, un accord jamais donné avant la date prévue, ou une publication retirée partout (C04-383)
 * n'est pas une publication parue : ni l'idée ni le sujet ne sont pris.
 */
const counts = (p: { status: string; day: string; visible: boolean }, today: string) =>
  p.visible && p.status !== "annule" && p.status !== "echec" && !(p.status === "a_valider" && p.day < today);

/** Avertissements de publications données : jour de fermeture (C04-370), répétition, date déjà passée dans le texte (tour 93). Ne vérifie aucun droit : appelé par listPosts. */
export async function postWarningsUnchecked(
  organizationId: string,
  posts: { id: string; establishmentId: string; day: string }[],
  dbx: DB = defaultDb,
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!posts.length) return out;
  const ests = [...new Set(posts.map((p) => p.establishmentId))];
  const settings = await dbx
    .select({ e: S.establishmentId, max: S.maxPostsPerDay, rep: S.repeatDays })
    .from(S)
    .where(and(eq(S.organizationId, organizationId), inArray(S.establishmentId, ests)));
  const days = posts.map((p) => p.day).sort();
  const all = await plannedUnchecked(
    organizationId,
    ests,
    addDaysIso(days[0]!, -90),
    addDaysIso(days.at(-1)!, 90),
    dbx,
  );
  const today = parisDay(new Date());
  // Fermé ce jour-là : dit seulement en ouvrant la publication, alors que le congé se note souvent après (C04-370).
  const shut = new Set<string>();
  const ahead = days.filter((d) => d >= today);
  if (ahead.length)
    for (const e of ests)
      for (const d of await closedDays(organizationId, e, ahead[0]!, ahead.at(-1)!, dbx)) shut.add(`${e}|${d}`);
  for (const p of posts) {
    const st = settings.find((x) => x.e === p.establishmentId) ?? { max: 2, rep: 14 };
    const me = all.find((x) => x.id === p.id);
    if (!me || me.status === "annule") continue;
    const w = repetitionWarnings(
      me as PlannedPost,
      all.filter((x) => x.establishmentId === p.establishmentId && counts(x, today)) as PlannedPost[],
      { maxPerDay: st.max, repeatDays: st.rep },
    );
    const past = alerteDatePassee(me.caption, p.day, today);
    if (past) w.unshift(past);
    if (shut.has(`${p.establishmentId}|${p.day}`) && me.source !== "fermeture" && !announcesClosure(me.caption))
      w.unshift(CLOSED_THAT_DAY);
    if (w.length) out.set(p.id, w);
  }
  return out;
}

function momentIdea(
  m: ReturnType<typeof seasonalMoments>[number],
  today: string,
  closed: boolean,
  name: string,
  program: (key: string) => string,
): ContentIdea {
  const on = m.day >= today ? ` Le ${m.day.split("-").reverse().join("/")}.` : "";
  return {
    key: `moment:${m.code}`,
    kind: "moment",
    title: `Annoncer ${m.label}`,
    detail: `${m.hint}${on}${closed ? " Vous êtes fermé ce jour-là d'après vos horaires." : ""}`,
    href: program(`moment:${m.code}`),
    caption: ideaCaption({ kind: "moment", hint: m.hint }, name),
    mediaId: null,
  };
}

/** Horaires conseillés et idées de contenu d'un établissement. */
export async function socialInsights(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const today = parisDay(now);
  const [best, [st]] = await Promise.all([
    bestTimesUnchecked(ctx.organizationId, e.id, now, dbx),
    dbx
      .select({ repeatDays: S.repeatDays, autoReviews: S.autoReviews, autoBestTimes: S.autoBestTimes })
      .from(S)
      .where(and(eq(S.establishmentId, e.id), eq(S.organizationId, ctx.organizationId))),
  ]);
  const repeatDays = st?.repeatDays ?? 14;
  const planned = await plannedUnchecked(
    ctx.organizationId,
    [e.id],
    addDaysIso(today, -Math.max(repeatDays, 30)),
    addDaysIso(today, 30),
    dbx,
  );
  // Chaque légende préparée une seule fois : elle l'était pour chaque plat et chaque moment (C10-142).
  const live = planned.filter((p) => counts(p, today)).map((p) => ({ ...p, spoken: spokenText(p.caption) }));
  // Sujet déjà traité : titre du visuel, ou nom du plat / du moment écrit dans la légende d'une photo.
  const since = addDaysIso(today, -repeatDays);
  const recent = live.filter((p) => p.day >= since);
  const recentKeys = new Set(recent.map((p) => p.key));
  const alreadyTold = (subject: string) =>
    recentKeys.has(repeatKey(subject)) || recent.some((p) => subjectIn(p.spoken, subject));
  const ideas: ContentIdea[] = [];
  // MKT-03 (choix de Jonas du 17/12 : « Partir d'une photo ») : une idée mène à « Programmer » à partir d'une photo.
  // L'idée est retrouvée par sa clé : son texte et sa photo sont déjà en place à l'ouverture.
  const program = (key?: string) =>
    `/instagram/programmer?${new URLSearchParams({ e: e.id, ...(key ? { idee: key } : {}) })}`;

  // Moments de l'année à venir. Fermé ce jour-là : l'idée reste (une ouverture spéciale se décide), mais elle le dit.
  const [usual, shut] = await Promise.all([
    usualOpening(ctx.organizationId, e.id, dbx),
    closedDays(ctx.organizationId, e.id, today, addDaysIso(today, 60), dbx),
  ]);
  for (const m of seasonalMoments(today)) {
    if (recentKeys.has(repeatKey(m.label)) || recent.some((p) => momentIn(p.spoken, m.code))) continue;
    const closed = (shut.includes(m.day) && !isPeriod(m.code)) || momentOnRestDay(m, usual);
    ideas.push(momentIdea(m, today, closed, e.name, program));
  }

  // Plats les plus vendus sur 30 jours, pas publiés récemment ; fiche avec photo d'abord.
  if (hasPermission(ctx, "recipes.view") && hasPermission(ctx, "sales.view")) {
    const R = schema.recipes;
    const sold = await bestSellersUnchecked(ctx.organizationId, e.id, today, dbx);
    const carte = await dbx
      .select({ id: R.id, name: R.name, course: R.course, createdAt: R.createdAt })
      .from(R)
      .where(and(eq(R.organizationId, ctx.organizationId), isNull(R.archivedAt), ne(R.course, "preparation")));
    // Jamais d'alcool proposé de lui-même (C04-217).
    const recipes = carte.filter((r) => !mentionsAlcohol(r.name, r.course === "boisson" ? houseDrinks([r.name]) : []));
    const byName = new Map(recipes.map((r) => [repeatKey(r.name), r]));
    const photos = await recipePhotos(
      ctx,
      recipes.map((r) => r.id),
      dbx,
    );
    const top = sold
      .map((s) => ({ s, r: byName.get(repeatKey(s.product!)) }))
      .filter((x) => x.r && !alreadyTold(x.r.name))
      .sort((a, b) => Number(photos.has(b.r!.id)) - Number(photos.has(a.r!.id)))
      .slice(0, 3);
    for (const { s, r } of top)
      ideas.push({
        key: `plat:${r!.id}`,
        kind: "plat",
        title: `Mettre en avant « ${r!.name} »`,
        detail: `${pluriel(s.qty.replace(/\.0+$/, "").replace(".", ","), "vendu")} en 30 jours, pas publié depuis ${repeatDays} jours${photos.has(r!.id) ? " ; sa photo est prête" : " ; ajoutez sa photo sur la fiche technique"}.`,
        href: program(`plat:${r!.id}`),
        caption: ideaCaption({ kind: "plat", dish: r!.name }, e.name),
        mediaId: photos.get(r!.id) ?? null,
      });
    // Nouveautés de la carte (fiches créées depuis 21 jours).
    const newSince = new Date(now.getTime() - 21 * 86_400_000);
    for (const r of recipes.filter((x) => x.createdAt >= newSince && !alreadyTold(x.name)).slice(0, 3)) {
      if (ideas.some((i) => i.key === `plat:${r.id}`)) continue;
      ideas.push({
        key: `nouveau:${r.id}`,
        kind: "nouveau",
        title: `Présenter la nouveauté « ${r.name} »`,
        detail: `Fiche technique créée le ${parisDay(r.createdAt).split("-").reverse().join("/")}${photos.has(r.id) ? ", photo prête" : ""}.`,
        href: program(`nouveau:${r.id}`),
        caption: ideaCaption({ kind: "nouveau", dish: r.name }, e.name),
        mediaId: photos.get(r.id) ?? null,
      });
    }
  }

  // Beaux avis récents non publiés (si la publication automatique des avis est éteinte).
  if (!st?.autoReviews && hasPermission(ctx, "reviews.view")) {
    const RV = schema.reviews;
    const rows = await dbx
      .select({ rating: RV.rating, author: RV.author, text: RV.text })
      .from(RV)
      .where(
        and(
          eq(RV.organizationId, ctx.organizationId),
          eq(RV.establishmentId, e.id),
          gte(RV.rating, 5),
          sql`char_length(coalesce(${RV.text}, '')) >= 20`,
          gte(RV.reviewedOn, addDaysIso(today, -14)),
        ),
      )
      .orderBy(desc(RV.reviewedOn), asc(RV.id))
      .limit(500);
    // Le plus récent qu'on peut montrer : mêmes règles que les publications automatiques (C04-235).
    let quote = "",
      told = false;
    for (const r of rows) {
      if (!isShowableReview({ rating: r.rating, text: r.text! })) continue;
      quote = anonymizeReviewExcerpt(r.text!, r.author, 400);
      // Déjà cité dans une publication récente : l'avis suivant (C04-366).
      const long = quote.length >= 20;
      const again = long && live.some((p) => reviewIn(p.spoken, quote));
      if (long && !again) break;
      told ||= again;
      quote = "";
    }
    if (rows.length && (quote || !told))
      ideas.push({
        key: "avis",
        kind: "avis",
        title:
          rows.length > 1
            ? `Partager un des ${rows.length} avis 5 ★ des 14 derniers jours`
            : "Partager l'avis 5 ★ des 14 derniers jours",
        detail: quote
          ? "Le plus récent qui s'y prête est repris dans la légende, sans le nom du client. Ajoutez une photo de la salle ou d'un plat."
          : "Aucun ne se prête à une citation tel quel : écrivez votre légende. Ajoutez une photo de la salle ou d'un plat.",
        href: program("avis"),
        caption: quote ? ideaCaption({ kind: "avis", text: quote }, e.name) : null,
        mediaId: null,
      });
  }

  // Photos jamais publiées sur les réseaux : même compte que « Mes photos » d'Instagram et Facebook (v0.635, MKX-12 :
  // avant, toute la médiathèque était comptée, photos de produits et fichiers compris, d'où 484 contre 7).
  const M = schema.mediaAssets;
  const [unused] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(M)
    .where(
      and(
        eq(M.organizationId, ctx.organizationId),
        isNull(M.archivedAt),
        sql`${M.source} <> 'produit'`,
        sql`${M.mime} IN ('image/jpeg', 'image/png', 'image/webp')`,
        sql`(${M.establishmentId} IS NULL OR ${M.establishmentId} = ${e.id})`,
        // Photos publiées dépliées une fois : avec « = ANY(…) », chaque photo relisait toutes les publications (C10-068).
        sql`NOT EXISTS (SELECT 1 FROM social_posts sp CROSS JOIN LATERAL unnest(sp.media_ids) AS publiee(id) WHERE publiee.id = ${M.id} AND sp.establishment_id = ${e.id} AND sp.status NOT IN ('annule', 'echec'))`,
      ),
    );
  if (unused && unused.n > 0)
    ideas.push({
      key: "photos",
      kind: "photos",
      title: pluriel(unused.n, "photo jamais publiée", "photos jamais publiées"),
      detail: "Elles attendent dans vos photos : choisissez-en une pour votre prochaine publication.",
      href: program(),
      caption: null,
      mediaId: null,
    });

  // Rythme : au moins 3 publications par semaine.
  const week = live.filter((p) => p.day > addDaysIso(today, -7) && p.day <= addDaysIso(today, 7)).length;
  if (week < 3)
    ideas.push({
      key: "rythme",
      kind: "rythme",
      title: "Publier plus régulièrement",
      detail: `${pluriel(week, "publication")} sur les 7 derniers et 7 prochains jours ; 3 par semaine au moins entretiennent la visibilité.`,
      href: program(),
      caption: null,
      mediaId: null,
    });

  return { best, ideas, autoBestTimes: st?.autoBestTimes ?? false, repeatDays };
}
