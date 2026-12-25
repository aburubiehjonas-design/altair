/**
 * Faits réels à partir desquels ALTAIR prépare seul une publication (menu du jour, fermetures, plats les plus vendus, moments
 * de l'année, beaux avis), partagés par les actualités Google et par Instagram et Facebook. Rien n'est inventé : une source
 * sans donnée est ignorée. Lecture seule ; les droits de la personne qui a réglé la préparation limitent ce qui est lu.
 */
import { and, asc, desc, eq, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { schema, type DB } from "@/lib/db/pool";
import { logged } from "@/lib/fallback";
import {
  anonymizeReviewExcerpt,
  closuresToAnnounce,
  isGenericSearch,
  isShowableReview,
  seasonalMoments,
  type EstablishmentInfo,
  type PostFacts,
} from "@/lib/google-posts/rules";
import { focusKeyword } from "@/lib/seo/keyword-plan";
import { establishmentConnection, type GoogleEstConfig } from "@/lib/services/marketing/google-connection";
import { menuEngineering } from "@/lib/services/purchasing/menu-engineering";
import { addDaysIso, parisDay } from "@/lib/social/rules";
import { formatPrice, parseContent } from "@/lib/studio/rules";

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
  const kws = ((ec?.publicConfig ?? {}) as GoogleEstConfig).insights?.keywords ?? [];
  const found = [...kws].sort((a, b) => (b.count ?? b.below ?? 0) - (a.count ?? a.below ?? 0)).map((k) => k.keyword);
  // Mot-clé choisi par le restaurant (v0.677, page Mots-clés) : un par actualité, à tour de rôle, avant les recherches réelles.
  const SP = schema.seoProfiles;
  const [prof] = await dbx
    .select({ keywords: SP.keywords })
    .from(SP)
    .where(and(eq(SP.organizationId, organizationId), eq(SP.establishmentId, establishmentId)));
  const focus = focusKeyword(prof?.keywords ?? [], found, Math.floor(now.getTime() / 86_400_000));
  // Le mot-clé choisi par le restaurant passe toujours ; une recherche relevée, seulement sans nom propre.
  const shown = found.filter((k) => k !== focus && isGenericSearch(k, e?.city));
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
        const c = parseContent(v.template as "menu_du_jour", v.content);
        const vday = parisDay(v.updatedAt);
        if (
          c.template === "menu_du_jour" &&
          st.srcMenu &&
          (slotDay === vday || slotDay === addDaysIso(vday, 1)) &&
          now.getTime() - v.updatedAt.getTime() <= 2 * 86_400_000
        ) {
          const dishes = c.data.items.map((i) => i.name).filter((x): x is string => !!x);
          const offers = c.data.offers
            .filter((o) => o.label)
            .map((o) => `${o.label}${o.price ? ` (${formatPrice(o.price)})` : ""}`);
          if (dishes.length)
            out.push({ source: "menu_du_jour", key: `${v.id}:${vday}`, day: slotDay, dishes, offers, visualId: v.id });
        }
        if (c.template === "evenement" && st.srcEvents && c.data.title)
          out.push({
            source: "evenement",
            key: v.id,
            title: c.data.title,
            when: c.data.when,
            description: c.data.description,
            visualId: v.id,
          });
      } catch {
        /* visuel incomplet : ignoré */
      }
    }
  }
  if (st.srcHours) {
    const X = schema.reservationExceptions;
    const RS = schema.reservationServices;
    // Seulement les fermetures : un simple changement de couverts n'est pas un changement d'horaires. La raison saisie reste
    // interne. Lecture large (60 jours de chaque côté) pour retrouver une fermeture de plusieurs jours en entier.
    const rows = await dbx
      .select({ id: X.id, day: X.day, serviceId: X.serviceId, service: RS.name })
      .from(X)
      .leftJoin(RS, and(eq(RS.id, X.serviceId), eq(RS.organizationId, org)))
      .where(
        and(
          eq(X.organizationId, org),
          eq(X.establishmentId, est),
          eq(X.closed, true),
          gte(X.day, addDaysIso(slotDay, -60)),
          lte(X.day, addDaysIso(slotDay, 60)),
        ),
      )
      .orderBy(asc(X.day));
    const told = new Set([...used].filter((k) => k.startsWith("horaires|")).map((k) => k.slice("horaires|".length)));
    for (const c of closuresToAnnounce(rows, told))
      if (c.to >= slotDay && c.from <= addDaysIso(slotDay, 14))
        out.push({
          source: "horaires",
          key: c.ids[0]!,
          day: c.from,
          until: c.to === c.from ? null : c.to,
          closed: !c.serviceId,
          service: c.service,
        });
  }
  if (st.srcBestSellers && ctx && hasPermission(ctx, "recipes.view") && hasPermission(ctx, "sales.view")) {
    try {
      const me = await menuEngineering(ctx, [est], { from: addDaysIso(today, -28), to: addDaysIso(today, -1) }, dbx);
      const items = me.groups
        .flatMap((g) => g.items)
        .sort((a, b) => b.quantity.cmp(a.quantity))
        .slice(0, 3)
        .map((i) => i.label);
      const monday = addDaysIso(slotDay, -((new Date(`${slotDay}T12:00:00Z`).getUTCDay() + 6) % 7));
      if (items.length >= 2) out.push({ source: "meilleures_ventes", key: `semaine-${monday}`, items });
    } catch {
      /* ventes ou fiches indisponibles : source ignorée */
    }
  }
  if (st.srcSeasonal) for (const m of seasonalMoments(slotDay)) out.push({ source: "saison", key: m.code, moment: m });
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
    let kept = 0;
    for (const r of rows) {
      if (used.has(`avis|${r.id}`)) continue;
      if (kept >= 5) break;
      if (!isShowableReview({ rating: r.rating, text: r.text! })) continue;
      const excerpt = anonymizeReviewExcerpt(r.text!, r.author);
      if (excerpt.length >= 20) {
        out.push({ source: "avis", key: r.id, rating: r.rating, excerpt });
        kept++;
      }
    }
  }
  return out;
}
