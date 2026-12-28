/** Avis Google : ce que Google répond pour une fiche, avant toute écriture dans la base. */
import { and, count, eq, isNotNull, max } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { GoogleError, listReviews, type GoogleFetcher } from "@/lib/google/business";
import { fetchInsights } from "@/lib/google/insights";
import { todayParis } from "@/lib/web/scope";
import { accessToken, safeError, type GoogleEstConfig } from "@/lib/services/marketing/google-connection";

const V = schema.reviews;
/** Intervalle minimal entre deux relevés des chiffres de la fiche (API Performance : données journalières). */
export const INSIGHTS_INTERVAL_MS = 12 * 3_600_000;

/**
 * Import des anciens avis fini alors que Google en annonce plus qu'ALTAIR n'en a : relu depuis le début, 6 heures après un
 * abandon, sinon une fois par semaine (Google peut compter des avis qu'il ne montre pas : inutile de relire sans cesse).
 */
const REPRISE_APRES_ABANDON_MS = 6 * 3_600_000;
const REPRISE_MS = 7 * 86_400_000;

/** Avis récents, reprise des plus anciens et chiffres de la fiche. */
export async function lireFicheGoogle(
  {
    organizationId,
    establishmentId,
    location,
    prevCfg,
  }: { organizationId: string; establishmentId: string; location: string; prevCfg: GoogleEstConfig },
  now: Date,
  dbx: DB,
  f?: GoogleFetcher,
) {
  const token = await accessToken(organizationId, dbx, f, now);
  const [last] = await dbx
    .select({ at: max(V.externalUpdatedAt) })
    .from(V)
    .where(
      and(
        eq(V.organizationId, organizationId),
        eq(V.establishmentId, establishmentId),
        eq(V.source, "google"),
        isNotNull(V.externalId),
      ),
    );
  const since = last?.at ? new Date(new Date(last.at).getTime() - 86_400_000) : null;
  const recent = await listReviews(token, location, { since }, f);
  const { rating } = recent;
  // Avis plus anciens que ceux d'une lecture (1 000 au plus) : chaque synchronisation reprend 1 000 avis plus loin, là où la
  // précédente s'est arrêtée, jusqu'au dernier (`backfillDone`). Une fiche déjà lue avant v0.303 avec moins d'avis dans ALTAIR
  // que chez Google relit une fois depuis le début pour obtenir le jeton de reprise. Erreur : la reprise
  // réessaie aux lectures suivantes. Une panne passagère (Google saturé, coupure) ne compte pas ; après 3 refus de suite, le
  // jeton est abandonné et la liste sera relue depuis le début (K-388). La lecture des nouveaux avis n'est pas touchée.
  let backfillToken = prevCfg.backfillToken ?? null,
    backfillDone = prevCfg.backfillDone === true,
    backfillError: string | null = null,
    backfillFailures = 0,
    backfillCheckedAt = prevCfg.backfillCheckedAt ?? null;
  const wait = prevCfg.backfillError ? REPRISE_APRES_ABANDON_MS : REPRISE_MS;
  const due = !backfillCheckedAt || now.getTime() - Date.parse(backfillCheckedAt) >= wait;
  // Abandonné, pas encore l'heure de reprendre : l'écran continue de le dire.
  if (backfillDone && !due) backfillError = prevCfg.backfillError ?? null;
  let older: Record<string, unknown>[] = [];
  try {
    if (backfillToken) {
      const b = await listReviews(token, location, { pageToken: backfillToken }, f);
      older = b.items;
      backfillToken = b.nextPageToken;
      backfillDone = !backfillToken;
    } else if (!since) {
      backfillToken = recent.nextPageToken;
      backfillDone = !backfillToken;
    } else if (rating && (!backfillDone || due)) {
      const [cnt] = await dbx
        .select({ n: count() })
        .from(V)
        .where(
          and(
            eq(V.organizationId, organizationId),
            eq(V.establishmentId, establishmentId),
            eq(V.source, "google"),
            isNotNull(V.externalId),
          ),
        );
      if (Number(cnt?.n ?? 0) < rating.total) {
        const full = await listReviews(token, location, {}, f);
        older = full.items;
        backfillToken = full.nextPageToken;
      }
      backfillDone = !backfillToken;
      backfillCheckedAt = now.toISOString();
    }
    if (prevCfg.backfillToken && backfillDone) backfillCheckedAt = now.toISOString();
  } catch (e) {
    backfillError = safeError(e);
    const passing = !(e instanceof GoogleError) || e.retryable;
    backfillFailures = (prevCfg.backfillFailures ?? 0) + (passing ? 0 : 1);
    if (backfillFailures >= 3) {
      backfillToken = null;
      backfillDone = true;
      backfillFailures = 0;
      backfillCheckedAt = now.toISOString();
    }
  }
  const items = [...recent.items, ...older];
  // Chiffres de la fiche : au plus toutes les 12 heures ; une erreur ici n'empêche pas la lecture des avis.
  let insights = prevCfg.insights ?? null,
    insightsError = prevCfg.insightsError ?? null;
  // Relue aussi tout de suite si la fiche gardée date d'avant le lien d'avis (v0.303) ou les liens de la fiche (v0.430).
  let insightsRefresh = prevCfg.insightsRefresh === true;
  if (
    !insights ||
    insightsRefresh ||
    now.getTime() - Date.parse(insights.fetchedAt) > INSIGHTS_INTERVAL_MS ||
    (insights.info && (insights.info.reviewUri === undefined || insights.info.links === undefined))
  ) {
    try {
      insights = await fetchInsights(token, location, todayParis(now), now, f, prevCfg.insights ?? null);
      insightsError = null;
      // Coordonnées pas relues cette fois (coupure) : la fiche qui vient de changer reste à relire.
      insightsRefresh = insightsRefresh && insights.info === (prevCfg.insights?.info ?? null);
    } catch (e) {
      insightsError = safeError(e);
    }
  }
  return {
    items,
    rating,
    insights,
    insightsError,
    insightsRefresh,
    backfillToken,
    backfillDone,
    backfillError,
    backfillFailures,
    backfillCheckedAt,
  };
}
