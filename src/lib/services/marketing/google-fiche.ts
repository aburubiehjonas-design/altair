/**
 * Marketing › Google › Ma fiche (v0.293) : la fiche Google d'un établissement en un écran.
 * - Chiffres de la fiche (vues Maps/Recherche, appels, itinéraires, site, réservations), recherches, infos : relevés par la
 *   synchronisation Google (API Performance et Information, au plus toutes les 12 h). Sans accès Google : « Donnée manquante ».
 * - Avis du mois face au mois dernier, répartition des étoiles, taux de réponse : avis Google enregistrés dans ALTAIR.
 * - Compteur « vers la note suivante » : note exacte (somme des avis lus quand ALTAIR les a tous, sinon note et total de Google,
 *   y compris quand Google a supprimé des avis encore présents dans ALTAIR).
 * Lecture seule : `reviews.view`, établissement vérifié, aucune écriture.
 */
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { countFigure, missingFigure, percentFigure, type FigureOpts } from "@/lib/reports/closing";
import type { Figure } from "@/lib/finance";
import { addMonths, insightsEnd, type GoogleInsights, type PerfTotals } from "@/lib/google/insights";
import {
  addDaysIso,
  ficheCompleteness,
  monthCompare,
  prevMonth,
  ratingCounter,
  starSplit,
  trendPct,
  type FicheTodo,
} from "@/lib/reputation/fiche";
import { ratingFromApi } from "@/lib/reputation/platforms";
import {
  establishmentConnection,
  establishmentConnections,
  isConnected,
  locationOf,
  orgConnection,
  type GoogleEstConfig,
} from "@/lib/services/marketing/google-connection";
import { requireEstablishment } from "@/lib/services/core/scope";

const V = schema.reviews;
export const PERF_SOURCE = "Google Business Profile, API Performance (vues, appels, itinéraires, clics)";
export const REVIEWS_SOURCE = "Avis Google lus par ALTAIR (API Business Profile)";
export const WAITING = "Première lecture des chiffres Google en cours.";

type Kpi = "views" | "interactions" | "calls" | "directions" | "website" | "bookings";
const KPI_LABEL: Record<Kpi, string> = {
  views: "Vues de la fiche",
  interactions: "Interactions",
  calls: "Appels",
  directions: "Itinéraires",
  website: "Clics vers le site",
  bookings: "Réservations",
};
const KPI_FORMULA: Record<Kpi, string> = {
  views: "vues sur Google Maps + vues dans la recherche Google (ordinateur et mobile), 28 derniers jours",
  interactions: "appels + itinéraires + clics vers le site + réservations + clics sur le menu, 28 derniers jours",
  calls: "clics sur « Appeler », 28 derniers jours",
  directions: "demandes d'itinéraire, 28 derniers jours",
  website: "clics vers le site, 28 derniers jours",
  bookings: "réservations faites depuis la fiche, 28 derniers jours",
};

export interface FicheKpi {
  figure: Figure;
  trend: number | null;
}

/** Pourquoi les chiffres de la fiche manquent. */
function missingReason(connected: boolean, located: boolean, cfg: GoogleEstConfig) {
  return !connected
    ? "Compte Google non relié (Connexion Google)."
    : !located
      ? "Établissement Google non choisi (Connexion Google)."
      : cfg.insightsError
        ? cfg.insightsError
        : WAITING;
}

function shownRating(g: GoogleEstConfig["rating"] | null, readCount: number, readSum: number) {
  return g && g.total !== readCount
    ? { average: g.average, total: g.total, source: "google" as const, at: g.at }
    : readCount
      ? { average: readSum / readCount, total: readCount, source: "altair" as const, at: null }
      : null;
}

/**
 * Note Google de chaque restaurant, la même sur tous les écrans (C21-290) : celle de Google tant qu'ALTAIR n'a pas lu tous
 * les avis, sinon la moyenne exacte des avis lus. Un restaurant sans note ni avis Google n'est pas dans la liste.
 */
export async function googleNotes(ctx: AccessContext, ids: readonly string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.view");
  if (!ids.length) return [];
  const linked = new Map(
    (await establishmentConnections(ctx.organizationId, dbx)).filter(locationOf).map((c) => [c.establishmentId, c]),
  );
  const rows = await dbx
    .select({ id: V.establishmentId, n: sql<number>`count(*)::int`, sum: sql<number>`sum(${V.rating})::int` })
    .from(V)
    .where(and(eq(V.organizationId, ctx.organizationId), inArray(V.establishmentId, [...ids]), eq(V.source, "google")))
    .groupBy(V.establishmentId);
  const read = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id) => {
    const c = linked.get(id),
      r = read.get(id);
    const g = c ? (((c.publicConfig ?? {}) as GoogleEstConfig).rating ?? null) : null;
    const x = shownRating(g, r?.n ?? 0, r?.sum ?? 0);
    const average = x ? ratingFromApi(x.average) : null;
    return x && average ? [{ id, average, total: x.total, read: r?.n ?? 0 }] : [];
  });
}

export async function getGoogleFiche(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  assertPermission(ctx, "reviews.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(
      and(eq(schema.establishments.id, establishmentId), eq(schema.establishments.organizationId, ctx.organizationId)),
    );
  const [org] = await dbx
    .select({ isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  const isDemo = !!org?.isDemo;

  const [oc, ec] = await Promise.all([
    orgConnection(ctx.organizationId, dbx),
    establishmentConnection(ctx.organizationId, establishmentId, dbx),
  ]);
  const connected = isConnected(oc);
  const location = locationOf(ec);
  const cfg = (ec?.publicConfig ?? {}) as GoogleEstConfig;
  const insights: GoogleInsights | null = location ? (cfg.insights ?? null) : null;

  // Performance (28 jours glissants, fin = veille) ; absent = « Donnée manquante ».
  // Les chiffres s'arrêtent au dernier jour compté par Google : un relevé ancien n'est jamais daté d'hier.
  const end = insights ? insightsEnd(insights) : addDaysIso(today, -1);
  const perfPeriod = insights ? { from: addDaysIso(end, -27), to: end } : { from: addDaysIso(today, -28), to: end };
  const reason = missingReason(connected, !!location, cfg);
  const perfOpts: FigureOpts = {
    period: perfPeriod,
    sources: [PERF_SOURCE],
    isDemo,
    lastSyncAt: insights?.fetchedAt ?? null,
    formula: "",
  };
  const kpi = (k: Kpi): FicheKpi =>
    insights
      ? {
          figure: countFigure(`google.fiche.${k}`, KPI_LABEL[k], insights.last28[k as keyof PerfTotals], {
            ...perfOpts,
            formula: KPI_FORMULA[k],
          }),
          trend: trendPct(insights.last28[k as keyof PerfTotals], insights.prev28[k as keyof PerfTotals]),
        }
      : {
          figure: missingFigure(`google.fiche.${k}`, KPI_LABEL[k], "count", reason, {
            ...perfOpts,
            formula: KPI_FORMULA[k],
          }),
          trend: null,
        };
  const kpis = (Object.keys(KPI_LABEL) as Kpi[]).map(kpi);

  // Avis Google enregistrés (13 derniers mois suffisent pour le mois, la répartition et le rythme ; le total vient de Google).
  const since = `${addMonths(today.slice(0, 7), -12)}-01`;
  const rows = await dbx
    .select({ reviewedOn: V.reviewedOn, rating: V.rating, repliedAt: V.repliedAt })
    .from(V)
    .where(
      and(
        eq(V.organizationId, ctx.organizationId),
        eq(V.establishmentId, establishmentId),
        eq(V.source, "google"),
        gte(V.reviewedOn, since),
      ),
    );
  const [read] = await dbx
    .select({ n: sql<number>`count(*)::int`, sum: sql<number>`coalesce(sum(${V.rating}), 0)::int` })
    .from(V)
    .where(
      and(eq(V.organizationId, ctx.organizationId), eq(V.establishmentId, establishmentId), eq(V.source, "google")),
    );
  const month = monthCompare(
    rows.map((r) => r.reviewedOn),
    today,
  );
  const monthRatings = rows
    .filter((r) => r.reviewedOn.startsWith(month.month) && r.reviewedOn <= today)
    .map((r) => r.rating);
  const fiveLast30 = rows.filter(
    (r) => r.rating === 5 && r.reviewedOn > addDaysIso(today, -30) && r.reviewedOn <= today,
  ).length;

  // Note exacte : la somme des avis quand ALTAIR les a tous lus ; sinon la note et le total relevés chez Google.
  const { n: readCount, sum: readSum } = read!;
  const g = location ? (cfg.rating ?? null) : null;
  const rating = shownRating(g, readCount, readSum);
  const counter = rating ? ratingCounter(rating.average, rating.total, monthRatings, fiveLast30) : null;

  const reviewOpts: FigureOpts = {
    period: { from: `${month.month}-01`, to: today },
    sources: [REVIEWS_SOURCE],
    isDemo,
    formula: "",
    missingReason: "Aucun avis Google enregistré.",
  };
  // « 12 derniers mois » à l'écran : la lecture remonte au 1er du mois, jusqu'à 13 mois.
  const lastYear = rows.filter((r) => r.reviewedOn > addDaysIso(today, -365) && r.reviewedOn <= today);
  const last90 = rows.filter((r) => r.reviewedOn > addDaysIso(today, -90) && r.reviewedOn <= today);
  const responseRate = percentFigure(
    "google.fiche.response_rate",
    "Taux de réponse (90 jours)",
    last90.filter((r) => r.repliedAt).length,
    last90.length,
    {
      ...reviewOpts,
      period: { from: addDaysIso(today, -89), to: today },
      formula: "avis Google avec réponse ÷ avis Google des 90 derniers jours × 100",
    },
  );
  const monthFigure = countFigure("google.fiche.month_reviews", "Avis reçus ce mois-ci", month.current, {
    ...reviewOpts,
    formula: "avis Google datés du 1er du mois à aujourd'hui",
  });
  const prevFigure = countFigure("google.fiche.prev_month_reviews", "Avis reçus le mois dernier", month.previous, {
    ...reviewOpts,
    period: { from: `${prevMonth(month.month)}-01`, to: addDaysIso(`${month.month}-01`, -1) },
    formula: "avis Google datés du mois dernier",
  });

  // Fiche complète : seulement ce que Google renvoie (sans accès, la liste n'est pas inventée).
  const info = insights?.info ?? null;
  const items: FicheTodo[] = info
    ? [
        { done: !!info.description, label: "Description de l'établissement" },
        { done: !!info.hours, label: "Horaires d'ouverture" },
        { done: info.hasSpecialHours, label: "Horaires exceptionnels (jours fériés, fêtes)" },
        { done: !!info.phone, label: "Numéro de téléphone" },
        { done: !!info.website, label: "Lien vers le site" },
        { done: info.categories.length >= 2, label: "Catégories secondaires (ex. « Bar », « Brunch »)" },
      ]
    : [];

  return {
    name: est?.name ?? "",
    connected,
    location,
    title: cfg.title ?? null,
    address: cfg.address ?? null,
    lastSync: cfg.lastSync ?? null,
    insights,
    insightsError: location ? (cfg.insightsError ?? null) : null,
    missingReason: reason,
    /** Chiffres affichés mais plus relevés depuis un jour : la raison donnée par Google. */
    staleReason:
      insights && cfg.insightsError && now.getTime() - Date.parse(insights.fetchedAt) > READING_LATE_HOURS * 3_600_000
        ? cfg.insightsError
        : null,
    /** Chiffres lus, mais pas les coordonnées de la fiche. */
    infoReason: insights && !insights.info ? "Google n'a pas encore renvoyé les informations de la fiche." : reason,
    kpis,
    /** Dernier jour compté dans les chiffres de la fiche. */
    perfEnd: insights ? end : null,
    months: insights?.months ?? [],
    keywords: insights?.keywords ?? [],
    keywordsMonth: insights?.keywordsMonth ?? null,
    info,
    month,
    monthFigure,
    prevFigure,
    rating,
    counter,
    stars: starSplit(lastYear.map((r) => r.rating)),
    starsCount: lastYear.length,
    responseRate,
    completeness: ficheCompleteness(items),
  };
}

/** Sans lecture réussie depuis ce délai, l'écran le dit (une coupure passagère de Google ne doit pas inquiéter). */
export const READING_LATE_HOURS = 24;
export interface ReadingProblem {
  id: string;
  name: string;
  /** Dernière lecture réussie connue. */
  since: string | null;
  reason: string;
}
/**
 * Fiches reliées qu'ALTAIR ne lit plus (accès retiré, fiche refusée, lecture en échec depuis un jour) : sans ce message, les
 * avis et les chiffres affichés passent pour à jour. Une fiche jamais reliée, ou déliée exprès, n'est pas un problème.
 */
export async function googleReadingProblems(
  ctx: AccessContext,
  establishmentIds: readonly string[],
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<ReadingProblem[]> {
  assertPermission(ctx, "reviews.view");
  const ids = establishmentIds.filter((id) => ctx.establishmentIds === null || ctx.establishmentIds.includes(id));
  if (!ids.length) return [];
  const linked = (await establishmentConnections(ctx.organizationId, dbx)).filter(
    (c) => locationOf(c) && ids.includes(c.establishmentId!),
  );
  if (!linked.length) return [];
  const E = schema.establishments;
  const [org, names] = await Promise.all([
    orgConnection(ctx.organizationId, dbx),
    dbx
      .select({ id: E.id, name: E.name })
      .from(E)
      .where(
        and(
          eq(E.organizationId, ctx.organizationId),
          inArray(
            E.id,
            linked.map((c) => c.establishmentId!),
          ),
        ),
      ),
  ]);
  const nameOf = new Map(names.map((n) => [n.id, n.name]));
  return linked.flatMap((c) => {
    const cfg = (c.publicConfig ?? {}) as GoogleEstConfig;
    const since = cfg.rating?.at ?? null;
    const late = !since || now.getTime() - Date.parse(since) > READING_LATE_HOURS * 3_600_000;
    const reason = !isConnected(org)
      ? (org?.lastError ?? "Compte Google à relier de nouveau.")
      : c.lastError && (late || cfg.accessAlertAt)
        ? c.lastError
        : null;
    return reason ? [{ id: c.establishmentId!, name: nameOf.get(c.establishmentId!) ?? "", since, reason }] : [];
  });
}
