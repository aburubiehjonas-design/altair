import { rangerParNom } from "@/lib/format/ordre";
import { sql, and, eq, inArray, gte, lte } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import {
  type ReputationPeriodCode,
  reputationPeriod,
  establishmentReviewStats,
  monthlyRatings,
} from "@/lib/reputation/rules";
import {
  isIsoDay,
  type FigureOpts,
  ratingFigure,
  countFigure,
  percentFigure,
  averageDaysFigure,
} from "@/lib/reports/closing";
import { resolveEstablishmentScope } from "@/lib/services/core/scope";
import { V, ReviewError, orgIsDemo } from "@/lib/services/marketing/reputation-commun";

/* ───────── Analyse : comparatif entre établissements et courbe mensuelle (Figures) ───────── */

/**
 * D'où viennent vraiment les avis comptés (C04-084) : lus chez Google (identifiant Google), ou saisis et importés à la main.
 * L'avertissement « à la main » restait affiché alors que la fiche Google était reliée et lue.
 */
function reviewOrigins(rows: { fromGoogle: boolean }[]) {
  const google = rows.some((r) => r.fromGoogle),
    manual = rows.some((r) => !r.fromGoogle);
  return {
    sources: [
      ...(google ? ["Avis lus sur la fiche Google reliée"] : []),
      ...(manual || !google ? ["Avis saisis ou importés à la main"] : []),
    ],
    warnings: manual
      ? [google ? "Une partie des avis a été saisie ou importée à la main." : "Avis saisis ou importés à la main."]
      : [],
  };
}
const FROM_GOOGLE = sql<boolean>`${V.externalId} IS NOT NULL`;
const DELAY_WARNING =
  "Réponse enregistrée à la main : c'est la date d'enregistrement dans ALTAIR qui compte, pas celle de la plateforme.";

/** Période du comparatif : préréglage (90 jours, 12 mois, année) ou dates ISO, `from ≤ to`, 3 ans au plus. */
export function comparisonPeriod(
  opts: { preset?: string | null; from?: string | null; to?: string | null },
  today: string,
) {
  if (opts.from || opts.to) {
    const from = opts.from ?? "",
      to = opts.to ?? "";
    if (!isIsoDay(from) || !isIsoDay(to))
      throw new ReviewError("Période incomplète : choisissez une date de début et une date de fin.");
    if (from > to) throw new ReviewError("Période invalide : la date de début est après la date de fin.");
    if (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) > 1096 * 86_400_000)
      throw new ReviewError("Période trop longue (3 ans au plus).");
    return { from, to, code: null as ReputationPeriodCode | null };
  }
  const code = (["90j", "12m", "annee"] as const).find((c) => c === opts.preset) ?? "12m";
  return { ...reputationPeriod(code, today), code };
}

/**
 * Comparatif entre établissements (et ligne « Ensemble ») sur une période : note moyenne, nombre d'avis, taux de réponse,
 * délai moyen de réponse. Chaque valeur est une Figure ; un établissement sans avis donne « Donnée manquante », jamais 0.
 */
export async function reputationComparison(
  ctx: AccessContext,
  opts: {
    selection: string | "all";
    preset?: string | null;
    from?: string | null;
    to?: string | null;
    /** Sous-totaux (tableau de bord groupe : une ligne par société). */ groups?: {
      key: string;
      name: string;
      establishmentIds: string[];
    }[];
  },
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.view");
  const period = comparisonPeriod(opts, today);
  const ests = await resolveEstablishmentScope(ctx, opts.selection, dbx);
  if (!ests.length) return { period, rows: [], total: null, groups: [] };
  const names = await dbx
    .select({ id: schema.establishments.id, name: schema.establishments.name })
    .from(schema.establishments)
    .where(and(eq(schema.establishments.organizationId, ctx.organizationId), inArray(schema.establishments.id, ests)))
    .orderBy(schema.establishments.name)
    .then((l) => rangerParNom(l, (x) => x.name));
  const all = await dbx
    .select({
      establishmentId: V.establishmentId,
      rating: V.rating,
      reviewedOn: V.reviewedOn,
      repliedAt: V.repliedAt,
      replyOrigin: V.replyOrigin,
      fromGoogle: FROM_GOOGLE,
    })
    .from(V)
    .where(
      and(
        eq(V.organizationId, ctx.organizationId),
        inArray(V.establishmentId, ests),
        gte(V.reviewedOn, period.from),
        lte(V.reviewedOn, period.to),
      ),
    );
  const base: FigureOpts = {
    period: { from: period.from, to: period.to },
    sources: [],
    warnings: [],
    reliability: "medium",
    isDemo: await orgIsDemo(ctx.organizationId, dbx),
    missingReason: "Aucun avis sur la période.",
    formula: "",
  };
  const line = (establishmentId: string | null, name: string, rows: typeof all) => {
    const st = establishmentReviewStats(rows, period);
    const o: FigureOpts = { ...base, ...reviewOrigins(rows) };
    const typed = rows.some((r) => r.repliedAt && r.replyOrigin !== "google" && r.replyOrigin !== "auto");
    return {
      establishmentId,
      name,
      average: ratingFigure("reviews.cmp.average", "Note moyenne (sur 5)", st.ratings, {
        ...o,
        formula: "somme des notes ÷ nombre d'avis de la période (1 décimale)",
      }),
      count: countFigure("reviews.cmp.count", "Avis", st.count || null, {
        ...o,
        formula: "nombre d'avis datés dans la période",
      }),
      responseRate: percentFigure("reviews.cmp.response_rate", "Taux de réponse", st.replied, st.count, {
        ...o,
        formula: "avis avec réponse enregistrée ÷ avis de la période × 100",
      }),
      responseDelay: averageDaysFigure("reviews.cmp.response_days", "Délai moyen de réponse (jours)", st.delays, {
        ...o,
        reliability: "low",
        formula: "moyenne (date de la réponse, heure de Paris − date de l'avis), en jours entiers",
        warnings: [...(typed ? [DELAY_WARNING] : []), ...(o.warnings ?? [])],
        missingReason: st.count ? "Aucune réponse enregistrée sur la période." : "Aucun avis sur la période.",
      }),
    };
  };
  return {
    period,
    rows: names.map((e) =>
      line(
        e.id,
        e.name,
        all.filter((r) => r.establishmentId === e.id),
      ),
    ),
    total: names.length > 1 ? line(null, "Ensemble", all) : null,
    // Un sous-total ne lit que les établissements du périmètre déjà vérifié (aucun identifiant extérieur n'est pris en compte).
    groups: (opts.groups ?? []).map((g) => ({
      key: g.key,
      ...line(
        null,
        g.name,
        all.filter((r) => g.establishmentIds.includes(r.establishmentId) && ests.includes(r.establishmentId)),
      ),
    })),
  };
}

/** Note moyenne mois par mois (12 mois par défaut) : chaque point est une Figure ; un mois sans avis = « Donnée manquante ». */
export async function reputationMonthly(
  ctx: AccessContext,
  opts: { selection: string | "all" },
  today: string,
  months = 12,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.view");
  const n = Math.min(36, Math.max(1, Math.trunc(months)));
  const ests = await resolveEstablishmentScope(ctx, opts.selection, dbx);
  const points = monthlyRatings([], today, n);
  const from = `${points[0]!.month}-01`;
  const rows = ests.length
    ? await dbx
        .select({ rating: V.rating, reviewedOn: V.reviewedOn, fromGoogle: FROM_GOOGLE })
        .from(V)
        .where(
          and(
            eq(V.organizationId, ctx.organizationId),
            inArray(V.establishmentId, ests),
            gte(V.reviewedOn, from),
            lte(V.reviewedOn, today),
          ),
        )
    : [];
  const isDemo = await orgIsDemo(ctx.organizationId, dbx);
  return monthlyRatings(rows, today, n).map((p) => {
    const [y, m] = p.month.split("-").map(Number) as [number, number];
    const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    return {
      month: p.month,
      count: p.count,
      figure: ratingFigure("reviews.monthly.average", "Note moyenne du mois (sur 5)", p.ratings, {
        period: { from: `${p.month}-01`, to: last < today ? last : today },
        ...reviewOrigins(rows.filter((r) => r.reviewedOn.startsWith(p.month))),
        reliability: "medium",
        isDemo,
        formula: "somme des notes ÷ nombre d'avis du mois (1 décimale)",
        missingReason: "Aucun avis ce mois-ci.",
      }),
    };
  });
}
