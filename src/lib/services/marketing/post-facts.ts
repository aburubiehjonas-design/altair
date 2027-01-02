/**
 * Faits réels à partir desquels ALTAIR prépare seul une publication (menu du jour, fermetures, plats les plus vendus, moments
 * de l'année, beaux avis), partagés par les actualités Google et par Instagram et Facebook. Rien n'est inventé : une source
 * sans donnée est ignorée. Lecture seule ; les droits de la personne qui a réglé la préparation limitent ce qui est lu.
 */
import { photoInterne } from "@/lib/google-posts/photo-interne";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { schema, type DB } from "@/lib/db/pool";
import { allFor } from "@/lib/db/concurrency";
import { logged } from "@/lib/fallback";
import {
  anonymizeReviewExcerpt,
  closedWhen,
  closuresToAnnounce,
  isClosure,
  isGenericSearch,
  isPeriod,
  isoWeekday,
  isShowableReview,
  momentOnRestDay,
  quoteKey,
  seasonalMoments,
  type ClosedRow,
  type EstablishmentInfo,
  type PostFacts,
} from "@/lib/google-posts/rules";
import { aLieu, chezLieu, deLieu } from "@/lib/format/lieu";
import { houseDrinks, mentionsAlcohol } from "@/lib/marketing/alcohol";
import { normalizeLabelKey } from "@/lib/finance/sales-metrics-commun";
import { claimsSupported, ownWords } from "@/lib/seo/claims";
import { closedStatus } from "@/lib/seo/opening-ld";
import { shownHours } from "@/lib/seo/consistency";
import { focusKeyword } from "@/lib/seo/keyword-plan";
import { openingHours } from "@/lib/seo/rules";
import { establishmentConnection, type GoogleEstConfig } from "@/lib/services/marketing/google-connection";
import { googleListingInfo } from "@/lib/services/marketing/seo";
import { menuEngineering } from "@/lib/services/purchasing/menu-engineering";
import { dayRanges } from "@/lib/reservations/closed-ranges";
import { addDaysIso, parisDay } from "@/lib/social/rules";
import { formatPrice } from "@/lib/studio/rules";
import { parseContent } from "@/lib/studio/content-schema";

const V = schema.studioVisuals;

export interface FactSources {
  organizationId: string;
  establishmentId: string;
  srcMenu: boolean;
  srcEvents: boolean;
  srcHours: boolean;
  srcBestSellers: boolean;
  srcSeasonal: boolean;
  srcReviews: boolean;
  reviewMinRating: number;
}

/** Ce que le texte peut dire du restaurant : nom, lieu, style, mots-clés réels. */
export async function estInfo(
  organizationId: string,
  establishmentId: string,
  now: Date,
  dbx: DB,
): Promise<EstablishmentInfo> {
  const E = schema.establishments;
  const [e] = await dbx
    .select({ name: E.name, city: E.city, postalCode: E.postalCode, style: E.restaurantStyle })
    .from(E)
    .where(and(eq(E.id, establishmentId), eq(E.organizationId, organizationId)));
  // Recherches Google qui ont fait apparaître la fiche (relevées par la synchronisation des avis) : mots-clés locaux réels, jamais inventés.
  const ec = await establishmentConnection(organizationId, establishmentId, dbx).catch(logged("google-posts", null));
  const insights = ((ec?.publicConfig ?? {}) as GoogleEstConfig).insights;
  const kws = insights?.keywords ?? [];
  const found = [...kws].sort((a, b) => (b.count ?? b.below ?? 0) - (a.count ?? a.below ?? 0)).map((k) => k.keyword);
  // Mot-clé choisi par le restaurant (v0.677, page Mots-clés) : un par actualité, à tour de rôle, avant les recherches réelles.
  const SP = schema.seoProfiles;
  const [prof] = await dbx
    .select({ keywords: SP.keywords, cuisines: SP.cuisines, description: SP.description })
    .from(SP)
    .where(and(eq(SP.organizationId, organizationId), eq(SP.establishmentId, establishmentId)));
  const focus = focusKeyword(prof?.keywords ?? [], found, Math.floor(now.getTime() / 86_400_000));
  // Le mot-clé choisi par le restaurant passe toujours ; une recherche relevée, seulement sans nom propre et sans promesse
  // que le restaurant n'a pas faite lui-même : « #RestaurantHalal » sous l'actualité d'une brasserie (C04-242).
  const RC = schema.recipes;
  const dishes = found.length
    ? await dbx
        .select({ name: RC.name })
        .from(RC)
        .where(
          and(
            eq(RC.organizationId, organizationId),
            isNull(RC.archivedAt),
            inArray(RC.course, ["entree", "plat", "dessert"]),
          ),
        )
    : [];
  const own = ownWords([
    prof?.description,
    insights?.info?.description,
    ...(prof?.cuisines ?? []),
    ...(prof?.keywords ?? []),
    ...(insights?.info?.categories ?? []),
    ...dishes.map((d) => d.name),
  ]);
  const shown = found.filter((k) => k !== focus && isGenericSearch(k, e?.city) && claimsSupported(k, own));
  const keywords = focus ? [focus, ...shown] : shown;
  return {
    name: e?.name ?? "notre établissement",
    city: e?.city ?? null,
    postalCode: e?.postalCode ?? null,
    style: e?.style ?? null,
    keywords,
    today: parisDay(now),
  };
}

/**
 * Jours de fermeture connus entre deux dates : calendrier des réservations, fermetures notées dans HACCP et jours marqués
 * fermés sur la fiche Google reliée (C04-230). Un jour rouvert (« On est ouvert » dans HACCP) n'est plus une fermeture HACCP.
 */
export async function closedDays(organizationId: string, establishmentId: string, from: string, to: string, dbx: DB) {
  const X = schema.reservationExceptions,
    H = schema.haccpDaySettings;
  const [exceptions, [haccp], google] = await allFor(dbx, [
    () =>
      dbx
        .select({ day: X.day })
        .from(X)
        .where(
          and(
            eq(X.organizationId, organizationId),
            eq(X.establishmentId, establishmentId),
            eq(X.closed, true),
            isNull(X.serviceId),
            gte(X.day, from),
            lte(X.day, to),
          ),
        ),
    () =>
      dbx
        .select({ closures: H.closures, openDays: H.openDays, openOn: H.openOn })
        .from(H)
        .where(and(eq(H.organizationId, organizationId), eq(H.establishmentId, establishmentId))),
    () => googleListingInfo(organizationId, establishmentId, dbx),
  ]);
  const reopened = new Set([...(haccp?.openDays ?? []), haccp?.openOn]);
  const days = new Set(exceptions.map((x) => String(x.day)));
  for (const c of Array.isArray(haccp?.closures) ? haccp.closures : [])
    for (let d = c.from < from ? from : c.from; d <= c.to && d <= to; d = addDaysIso(d, 1))
      if (!reopened.has(d)) days.add(d);
  for (const s of google?.specialDays ?? []) if (s.closed && s.date >= from && s.date <= to) days.add(s.date);
  return [...days].sort();
}

/**
 * Fiche Google marquée fermée, temporairement ou définitivement (C21-282). Ce n'est pas une liste de jours : aucune fermeture
 * n'est annoncée d'après elle, car Google la pose parfois tout seul, sur la suggestion d'un internaute.
 */
export const listingClosed = async (organizationId: string, establishmentId: string, dbx: DB) =>
  closedStatus((await googleListingInfo(organizationId, establishmentId, dbx))?.openStatus);

/** Aucune invitation à venir ce jour-là : jour de fermeture connu, ou fiche Google marquée fermée. */
export const noVisitOn = async (organizationId: string, establishmentId: string, day: string, dbx: DB) =>
  !!(await listingClosed(organizationId, establishmentId, dbx)) ||
  (await closedDays(organizationId, establishmentId, day, day, dbx)).length > 0;

/**
 * Jours ouverts d'habitude (1 = lundi), d'après les horaires montrés aux clients : fiche Google reliée, sinon services de
 * réservation. null = horaires inconnus, rien n'en est déduit.
 */
export async function usualOpening(organizationId: string, establishmentId: string, dbx: DB) {
  const RS = schema.reservationServices;
  const [info, services] = await Promise.all([
    googleListingInfo(organizationId, establishmentId, dbx),
    dbx
      .select()
      .from(RS)
      .where(and(eq(RS.organizationId, organizationId), eq(RS.establishmentId, establishmentId), eq(RS.active, true))),
  ]);
  const days = [...new Set(shownHours(info?.week, openingHours(services)).map((h) => h.day))].sort();
  return { openWeekdays: days.length ? days : null, specialDays: info?.specialDays ?? [] };
}

/**
 * Fermetures connues autour d'un jour : calendrier des réservations, puis congés notés seulement dans HACCP ou sur la fiche
 * Google (C04-371), désignés par leur date. Lecture large (60 jours de chaque côté) pour retrouver des congés en entier.
 */
async function closureRows(organizationId: string, establishmentId: string, day: string, dbx: DB) {
  const X = schema.reservationExceptions;
  const RS = schema.reservationServices;
  // Seulement les fermetures : un simple changement de couverts n'est pas un changement d'horaires. La raison saisie reste
  // interne.
  const from = addDaysIso(day, -60),
    to = addDaysIso(day, 60);
  const rows: ClosedRow[] = await dbx
    .select({ id: X.id, day: X.day, serviceId: X.serviceId, service: RS.name })
    .from(X)
    .leftJoin(RS, and(eq(RS.id, X.serviceId), eq(RS.organizationId, organizationId)))
    .where(
      and(
        eq(X.organizationId, organizationId),
        eq(X.establishmentId, establishmentId),
        eq(X.closed, true),
        gte(X.day, from),
        lte(X.day, to),
      ),
    )
    .orderBy(asc(X.day));
  const listed = new Set(rows.filter((x) => !x.serviceId).map((x) => x.day));
  for (const d of await closedDays(organizationId, establishmentId, from, to, dbx))
    if (!listed.has(d)) rows.push({ id: d, day: d, serviceId: null, service: null });
  return rows;
}

/** Fermé ces jours-là toute l'année (« lundi » noté aussi en congé) : rien à annoncer. */
const onRestDays = (c: { from: string; to: string }, usual: { openWeekdays: number[] | null }) => {
  if (!usual.openWeekdays) return false;
  for (let d = c.from; d <= c.to; d = addDaysIso(d, 1)) if (usual.openWeekdays.includes(isoWeekday(d))) return false;
  return true;
};

/** Sources qui invitent à venir : jamais un jour où le restaurant est fermé (C04-211). */
export const INVITES: readonly string[] = ["photo", "menu_du_jour", "meilleures_ventes", "saison"];

export const PHOTO_REMOVED = "La photo a été retirée depuis la préparation : relisez avant de publier.";

/** Une des photos a été retirée de la photothèque depuis la préparation (C04-216) : c'est un refus, elle ne part pas seule. */
export async function photoRemoved(organizationId: string, mediaIds: readonly string[], dbx: DB): Promise<boolean> {
  const ids = [...new Set(mediaIds)];
  if (!ids.length) return false;
  const M = schema.mediaAssets;
  const kept = await dbx
    .select({ id: M.id })
    .from(M)
    .where(and(eq(M.organizationId, organizationId), inArray(M.id, ids), isNull(M.archivedAt)));
  return kept.length < ids.length;
}

export const DISH_RETIRED = "Le plat de la photo n'est plus à la carte : relisez avant de publier.";

/** Le plat d'une des photos a été retiré de la carte depuis la préparation (C04-350) : la file de photos l'écartait déjà. */
export async function dishRetired(organizationId: string, mediaIds: readonly string[], dbx: DB): Promise<boolean> {
  if (!mediaIds.length) return false;
  const M = schema.mediaAssets,
    R = schema.recipes;
  const [gone] = await dbx
    .select({ id: M.id })
    .from(M)
    .innerJoin(R, eq(R.id, M.recipeId))
    .where(and(eq(M.organizationId, organizationId), inArray(M.id, [...mediaIds]), isNotNull(R.archivedAt)))
    .limit(1);
  return !!gone;
}

export const REVIEW_CHANGED =
  "Le client a changé ou retiré l'avis cité depuis la préparation : relisez avant de publier.";

export const NAME_CHANGED =
  "Le texte porte l'ancien nom du restaurant, changé depuis la préparation : corrigez-le avant de publier.";
export const DISHES_GONE = "Un plat cité n'est plus à la carte : relisez avant de publier.";

export const LISTING_CLOSED =
  "Votre fiche Google indique que le restaurant est fermé : corrigez la fiche, ou relisez avant de publier.";

/** Code du journal pour une publication retenue ; sans code ici, la cause est le calendrier. */
export const HELD_FOR: Partial<Record<string, string>> = {
  [PHOTO_REMOVED]: "photo",
  [DISH_RETIRED]: "dish",
  [REVIEW_CHANGED]: "review",
  [NAME_CHANGED]: "name",
  [DISHES_GONE]: "dish",
  [LISTING_CLOSED]: "listing",
};

/** Texte réduit à des mots séparés par une espace, bordé d'espaces : un nom y est cherché entier. */
const inWords = (t: string) =>
  ` ${normalizeLabelKey(t)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;
const cites = (text: string, name: string) => inWords(name).trim() !== "" && inWords(text).includes(inWords(name));

/**
 * Le texte nomme un autre restaurant du même compte (C21-287) : une photo commune « Terrasse de La Cantine » partait seule sur la
 * fiche du Bistrot. Un nom d'un seul mot (« Lille », « Burger ») ne compte qu'après « à », « de » ou « chez » : un plat ou une
 * ville du même mot n'écarte rien.
 */
export async function namesAnotherPlace(
  organizationId: string,
  establishmentId: string,
  dbx: DB,
): Promise<(text: string | null) => boolean> {
  const E = schema.establishments;
  const all = await dbx.select({ id: E.id, name: E.name }).from(E).where(eq(E.organizationId, organizationId));
  const forms = (name: string) => {
    const [plain, ...placed] = formesDuNom(name).map((f) => inWords(f));
    return (plain!.trim().includes(" ") ? [plain!, ...placed] : placed.filter((f) => f !== plain)).filter((f) =>
      f.trim(),
    );
  };
  const own = new Set(all.filter((e) => e.id === establishmentId).flatMap((e) => [inWords(e.name), ...forms(e.name)]));
  const others = all.filter((e) => e.id !== establishmentId).flatMap((e) => forms(e.name));
  // Le nom le plus long d'abord : « Le Soleil d'Or » contient « Le Soleil ».
  const names = [...new Set([...own, ...others])].filter((f) => f.trim()).sort((a, b) => b.length - a.length);
  return (text) => {
    if (!text || !others.length) return false;
    let t = inWords(text);
    for (const f of names) {
      if (!t.includes(f)) continue;
      if (!own.has(f)) return true;
      t = t.replaceAll(f, " | ");
    }
    return false;
  };
}

/** Photo qu'ALTAIR ne prend jamais seul : son titre nomme un autre restaurant du compte, ou un usage interne (C04-486). */
export async function photosEcartees(
  organizationId: string,
  establishmentId: string,
  dbx: DB,
): Promise<(title: string | null) => boolean> {
  const ailleurs = await namesAnotherPlace(organizationId, establishmentId, dbx);
  return (title) => photoInterne(title) || ailleurs(title);
}

/** Un des plats cités (« vos coups de cœur ») a été retiré de la carte depuis la préparation (C21-276). */
async function citedDishGone(organizationId: string, written: { text: string; at: Date }, dbx: DB): Promise<boolean> {
  const RC = schema.recipes,
    SR = schema.salesProductRecipes;
  // Le nom cité est celui de la caisse : il est retrouvé par sa fiche technique.
  const gone = await dbx
    .select({ recipe: RC.name, product: SR.matchLabel })
    .from(RC)
    .leftJoin(SR, and(eq(SR.recipeId, RC.id), eq(SR.organizationId, organizationId)))
    .where(and(eq(RC.organizationId, organizationId), gte(RC.archivedAt, written.at)));
  const cited = gone.map((g) => g.product ?? g.recipe).filter((name) => cites(written.text, name));
  if (!cited.length) return false;
  // Une autre fiche porte le nom cité : le plat est toujours servi.
  const served = await dbx
    .select({ name: RC.name })
    .from(RC)
    .where(and(eq(RC.organizationId, organizationId), isNull(RC.archivedAt)));
  const names = new Set(served.map((r) => inWords(r.name)));
  return cited.some((name) => !names.has(inWords(name)));
}

/**
 * L'avis cité existe encore, avec la même note, peut toujours être montré et contient toujours l'extrait (C21-271). Un client
 * qui passait de 5 à 1 étoile avant l'heure prévue voyait partir ses anciens compliments. Un texte seulement complété reste vrai.
 */
async function reviewStillSaid(
  p: {
    organizationId: string;
    establishmentId: string;
    sourceKey: string | null;
    review?: { stars: number | null; quote: string | null };
  },
  dbx: DB,
): Promise<boolean> {
  if (!p.sourceKey) return true;
  const RV = schema.reviews;
  const [r] = await dbx
    .select({ rating: RV.rating, author: RV.author, text: RV.text })
    .from(RV)
    .where(
      and(
        sql`${RV.id}::text = ${p.sourceKey}`,
        eq(RV.organizationId, p.organizationId),
        eq(RV.establishmentId, p.establishmentId),
      ),
    );
  if (!r?.text || !isShowableReview({ rating: r.rating, text: r.text })) return false;
  const { stars, quote } = p.review ?? { stars: null, quote: null };
  if (stars !== null && Math.round(stars) !== Math.round(r.rating)) return false;
  const words = (t: string) => quoteKey(t).slice("citation|".length);
  return !quote || words(anonymizeReviewExcerpt(r.text, r.author, r.text.length + 1)).includes(words(quote));
}

/** Formes d'un nom dans une phrase : « Le Soleil », « au Soleil », « du Soleil », « chez Allard ». */
const formesDuNom = (nom: string) => [nom.trim(), aLieu(nom), deLieu(nom), chezLieu(nom)].map((x) => x.toLowerCase());

/** Le texte cite-t-il encore `ancien` ? « Le Soleil » devenu « Le Soleil d'Or » : le nouveau nom ne compte pas. */
export function citeAncienNom(texte: string, ancien: string, actuel: string): boolean {
  const vieux = ancien.trim().toLowerCase(),
    neuf = actuel.trim().toLowerCase();
  if (vieux.length < 3 || vieux === neuf) return false;
  let t = texte.toLowerCase();
  if (neuf.includes(vieux)) for (const f of formesDuNom(actuel)) t = t.replaceAll(f, " ");
  return formesDuNom(ancien).some((f) => t.includes(f));
}

/** Restaurant renommé depuis la préparation (tour 187) : le texte préparé partait tout seul sous l'ancien nom. */
export async function renamedSince(
  organizationId: string,
  establishmentId: string,
  written: { text: string; at: Date },
  dbx: DB,
): Promise<boolean> {
  const A = schema.auditLog,
    E = schema.establishments;
  const rows = await dbx
    .select({ before: sql<string | null>`${A.before}->>'name'`, now: E.name })
    .from(A)
    .innerJoin(E, and(eq(E.id, establishmentId), eq(E.organizationId, organizationId)))
    .where(
      and(
        eq(A.organizationId, organizationId),
        eq(A.entityType, "establishment"),
        eq(A.entityId, establishmentId),
        eq(A.action, "establishment.update"),
        gte(A.createdAt, written.at),
      ),
    );
  return rows.some((r) => !!r.before && citeAncienNom(written.text, r.before, r.now));
}

/**
 * Relecture juste avant un envoi que personne n'a validé (C04-211) : entre la préparation et l'heure prévue, une fermeture
 * a pu être ajoutée, déplacée ou retirée du calendrier. Rend la raison de ne pas l'envoyer, ou null si tout est encore vrai.
 */
export async function noLongerTrue(
  p: {
    organizationId: string;
    establishmentId: string;
    /** Origine au sens de `PostFacts` (« horaires » pour une fermeture). */
    source: string;
    sourceKey: string | null;
    /** Photos de la photothèque utilisées comme image. */
    mediaIds: readonly string[];
    /** Jour de publication (Paris). */
    day: string;
    /** Dates annoncées : celles des faits gardés, sinon retrouvées dans le texte écrit le jour `preparedOn`. */
    announced: { day: string; until?: string | null } | { text: string; preparedOn: string };
    /** Avis cité : la note montrée en étoiles et l'extrait tel qu'il partirait. */
    review?: { stars: number | null; quote: string | null };
    /** Texte qui partira, et le moment où il a été préparé. */
    written?: { text: string; at: Date };
  },
  dbx: DB,
): Promise<string | null> {
  if (p.written && (await renamedSince(p.organizationId, p.establishmentId, p.written, dbx))) return NAME_CHANGED;
  if (await photoRemoved(p.organizationId, p.mediaIds, dbx)) return PHOTO_REMOVED;
  // Fermé temporairement : seule l'annonce d'une fermeture reste vraie. Fermé définitivement : plus rien ne part seul.
  const shut = await listingClosed(p.organizationId, p.establishmentId, dbx);
  if (shut === "definitif" || (shut && p.source !== "horaires")) return LISTING_CLOSED;
  if (p.source === "horaires") {
    const groups = closuresToAnnounce(await closureRows(p.organizationId, p.establishmentId, p.day, dbx), new Set());
    const g = groups.find((x) => p.sourceKey !== null && isClosure(x, p.sourceKey));
    if (!g) return "La fermeture annoncée n'est plus dans le calendrier : relisez avant de publier.";
    const until = g.to === g.from ? null : g.to;
    const same =
      "text" in p.announced
        ? p.announced.text.includes(closedWhen({ day: g.from, until }, p.announced.preparedOn))
        : p.announced.day === g.from && (p.announced.until ?? null) === until;
    return same
      ? null
      : "Les dates de fermeture ont changé depuis la préparation : corrigez le texte avant de publier.";
  }
  if (p.source === "avis") return (await reviewStillSaid(p, dbx)) ? null : REVIEW_CHANGED;
  if (!INVITES.includes(p.source)) return null;
  if (await dishRetired(p.organizationId, p.mediaIds, dbx)) return DISH_RETIRED;
  if (p.source === "meilleures_ventes" && p.written && (await citedDishGone(p.organizationId, p.written, dbx)))
    return DISHES_GONE;
  const closed = await closedDays(p.organizationId, p.establishmentId, p.day, addDaysIso(p.day, 60), dbx);
  if (closed.includes(p.day)) return "Le restaurant est fermé ce jour-là : relisez avant de publier.";
  const moment = p.source === "saison" ? seasonalMoments(p.day).find((m) => m.code === p.sourceKey) : undefined;
  return moment &&
    ((closed.includes(moment.day) && !isPeriod(moment.code)) ||
      momentOnRestDay(moment, await usualOpening(p.organizationId, p.establishmentId, dbx)))
    ? `Le restaurant est fermé pour ${moment.label} : relisez avant de publier.`
    : null;
}

/** Ajouté à la raison : la personne garde le dernier mot, mais en le sachant. */
export const VALIDATE_AGAIN = "Rien n'est validé : validez de nouveau pour la garder telle quelle.";

/**
 * Même relecture quand une personne valide une proposition préparée quelques jours plus tôt (C21-274) : « Valider » faisait
 * partir les compliments d'un client qui les avait retirés, ou une fermeture annulée. Le texte affiché fait foi : corrigé à la
 * main, il n'est plus comparé à l'ancienne préparation. Déjà dite (`lastError`), la raison ne retient pas une seconde fois.
 */
export async function reasonToReread(
  p: {
    organizationId: string;
    establishmentId: string;
    source: string;
    sourceKey: string | null;
    mediaIds: readonly string[];
    text: string;
    createdAt: Date;
    scheduledFor: Date;
    approvedBy: string | null;
    lastError: string | null;
  },
  now: Date,
  dbx: DB,
): Promise<string | null> {
  if (p.approvedBy || !(p.sourceKey || p.mediaIds.length)) return null;
  const today = parisDay(now),
    planned = parisDay(p.scheduledFor);
  const quote = p.text.match(/«([^«»]*)»/u)?.[1]?.trim() || null;
  if (p.source === "avis" && !quote) return null;
  const why = await noLongerTrue(
    {
      ...p,
      day: planned < today ? today : planned,
      announced: { text: p.text, preparedOn: parisDay(p.createdAt) },
      review: { stars: p.text.match(/⭐/gu)?.length ?? null, quote },
      written: { text: p.text, at: p.createdAt },
    },
    dbx,
  );
  return why && why !== p.lastError ? why : null;
}

/**
 * Photo dont le plat est encore à la carte, ou sans plat lié (C04-296) : la photo d'un plat retiré partait toute seule sur
 * Google, Instagram ou Facebook. Elle reste dans la Photothèque.
 */
export const dishStillServed = sql`NOT EXISTS (SELECT 1 FROM recipes dish WHERE dish.id = ${schema.mediaAssets.recipeId} AND dish.archived_at IS NOT NULL)`;

/** Boissons de la carte (fiches techniques) à relire quand une publication préparée seule les cite (CA04-04). */
export async function menuDrinks(organizationId: string, dbx: DB): Promise<string[]> {
  const R = schema.recipes;
  const rows = await dbx
    .select({ name: R.name })
    .from(R)
    .where(and(eq(R.organizationId, organizationId), eq(R.course, "boisson"), isNull(R.archivedAt)));
  return houseDrinks(rows.map((r) => r.name));
}

/** Menu du jour ou événement préparé dans le Studio, s'il vaut pour ce jour. */
function visualFact(
  v: Pick<typeof V.$inferSelect, "id" | "template" | "content" | "updatedAt">,
  st: FactSources,
  { slotDay, open, usual }: { slotDay: string; open: boolean; usual: Awaited<ReturnType<typeof usualOpening>> },
  now: Date,
): PostFacts | null {
  const c = parseContent(v.template as "menu_du_jour", v.content);
  const vday = parisDay(v.updatedAt);
  if (
    c.template === "menu_du_jour" &&
    st.srcMenu &&
    open &&
    (!usual.openWeekdays || usual.openWeekdays.includes(isoWeekday(slotDay))) &&
    (slotDay === vday || slotDay === addDaysIso(vday, 1)) &&
    now.getTime() - v.updatedAt.getTime() <= 2 * 86_400_000
  ) {
    const dishes = c.data.items.map((i) => i.name).filter((x): x is string => !!x);
    const offers = c.data.offers
      .filter((o) => o.label)
      .map((o) => `${o.label}${o.price ? ` (${formatPrice(o.price)})` : ""}`);
    if (dishes.length)
      return { source: "menu_du_jour", key: `${v.id}:${vday}`, day: slotDay, dishes, offers, visualId: v.id };
  }
  if (c.template === "evenement" && st.srcEvents && c.data.title)
    return {
      source: "evenement",
      key: v.id,
      title: c.data.title,
      when: c.data.when,
      description: c.data.description,
      visualId: v.id,
    };
  return null;
}

/** Faits disponibles pour un créneau (sources activées seulement). Une donnée absente : la source est ignorée. */
export async function gatherCommonFacts(
  ctx: AccessContext | null,
  st: FactSources,
  slotDay: string,
  now: Date,
  dbx: DB,
  /** Faits déjà utilisés ou écartés (« source|clé ») : la source passe au suivant au lieu de s'arrêter. */
  used: ReadonlySet<string>,
): Promise<PostFacts[]> {
  const out: PostFacts[] = [];
  const org = st.organizationId,
    est = st.establishmentId;
  const today = parisDay(now);
  // Fiche Google marquée fermée : ni plat, ni fête, ni avis pour faire venir (C21-282).
  const shut = await listingClosed(org, est, dbx);
  if (shut === "definitif") return out;
  if (shut)
    st = { ...st, srcMenu: false, srcEvents: false, srcBestSellers: false, srcSeasonal: false, srcReviews: false };
  const closed = await closedDays(org, est, slotDay, addDaysIso(slotDay, 60), dbx);
  const open = !closed.includes(slotDay);
  const usual = await usualOpening(org, est, dbx);
  if (st.srcMenu || st.srcEvents) {
    const visuals = await dbx
      .select({ id: V.id, template: V.template, content: V.content, updatedAt: V.updatedAt })
      .from(V)
      .where(
        and(
          eq(V.organizationId, org),
          eq(V.establishmentId, est),
          inArray(V.template, ["menu_du_jour", "evenement"]),
          gte(V.updatedAt, new Date(now.getTime() - 14 * 86_400_000)),
        ),
      )
      .orderBy(desc(V.updatedAt))
      .limit(20);
    for (const v of visuals) {
      try {
        const fact = visualFact(v, st, { slotDay, open, usual }, now);
        if (fact) out.push(fact);
      } catch {
        /* visuel incomplet : ignoré */
      }
    }
  }
  if (st.srcHours) {
    const rows = await closureRows(org, est, slotDay, dbx);
    const told = new Set([...used].filter((k) => k.startsWith("horaires|")).map((k) => k.slice("horaires|".length)));
    for (const c of closuresToAnnounce(rows, told))
      if (c.to >= slotDay && c.from <= addDaysIso(slotDay, 14) && !(c.serviceId === null && onRestDays(c, usual)))
        out.push({
          source: "horaires",
          key: c.ids[0]!,
          day: c.from,
          until: c.to === c.from ? null : c.to,
          closed: !c.serviceId,
          service: c.service,
        });
  }
  if (st.srcBestSellers && open && ctx && hasPermission(ctx, "recipes.view") && hasPermission(ctx, "sales.view")) {
    try {
      const me = await menuEngineering(ctx, [est], { from: addDaysIso(today, -28), to: addDaysIso(today, -1) }, dbx);
      const monday = addDaysIso(slotDay, -((new Date(`${slotDay}T12:00:00Z`).getUTCDay() + 6) % 7));
      // Déjà cités ces quatre dernières semaines : les suivants du classement, jamais deux fois la même liste (C04-218).
      const told = [7, 14, 21].filter((d) => used.has(`meilleures_ventes|semaine-${addDaysIso(monday, -d)}`)).length;
      const items = me.groups
        // « Vos coups de cœur » : des plats, pas le café ni la bière, vendus plus que tout le reste (C04-217).
        .filter((g) => ["entree", "plat", "dessert"].includes(g.group))
        .flatMap((g) => g.items)
        // Retiré de la carte depuis : jamais annoncé comme coup de cœur (C04-296).
        .filter((i) => !me.retired.has(i.key) && !mentionsAlcohol(i.label))
        .sort((a, b) => b.quantity.cmp(a.quantity))
        .slice(told * 3, told * 3 + 3)
        .map((i) => i.label);
      if (items.length >= 2) out.push({ source: "meilleures_ventes", key: `semaine-${monday}`, items });
    } catch {
      /* ventes ou fiches indisponibles : source ignorée */
    }
  }
  // « Vous accueille pour l'occasion » : jamais pour une fête où le restaurant est fermé. Une période (fêtes de fin d'année)
  // reste annoncée : fermer le 24 décembre privait le restaurant de toute publication de fin d'année (C04-231).
  if (st.srcSeasonal && open)
    for (const m of seasonalMoments(slotDay))
      if ((isPeriod(m.code) || !closed.includes(m.day)) && !momentOnRestDay(m, usual))
        out.push({ source: "saison", key: m.code, moment: m });
  if (st.srcReviews) {
    const RV = schema.reviews;
    const rows = await dbx
      .select({ id: RV.id, rating: RV.rating, author: RV.author, text: RV.text })
      .from(RV)
      .where(
        and(
          eq(RV.organizationId, org),
          eq(RV.establishmentId, est),
          gte(RV.rating, st.reviewMinRating),
          isNotNull(RV.text),
          // Date de l'avis, pas de son import : une fiche tout juste reliée apporte des avis de plusieurs années.
          gte(RV.reviewedOn, addDaysIso(today, -30)),
          sql`char_length(trim(${RV.text})) >= 20`,
        ),
      )
      .orderBy(desc(RV.rating), desc(RV.reviewedOn), desc(RV.createdAt))
      .limit(100);
    const elsewhere = await namesAnotherPlace(org, est, dbx);
    let kept = 0;
    for (const r of rows) {
      if (used.has(`avis|${r.id}`)) continue;
      if (kept >= 5) break;
      if (!isShowableReview({ rating: r.rating, text: r.text! }) || elsewhere(r.text)) continue;
      const excerpt = anonymizeReviewExcerpt(r.text!, r.author);
      if (excerpt.length >= 20 && !used.has(quoteKey(excerpt))) {
        out.push({ source: "avis", key: r.id, rating: r.rating, excerpt });
        kept++;
      }
    }
  }
  return out;
}

/**
 * Fermeture d'au moins trois jours, en cours ou qui commence d'ici deux jours : une annonce payée ou une newsletter
 * envoyée maintenant tomberait porte close (C04-295, C04-301). Null sinon.
 */
export async function closingSoon(org: string, est: string, today: string, dbx: DB) {
  const days = await closedDays(org, est, today, addDaysIso(today, 62), dbx);
  const range = dayRanges(days, 63).find((r) => r.from <= addDaysIso(today, 2) && r.to >= addDaysIso(r.from, 2));
  return range ? { ...range, now: range.from === today } : null;
}
