/**
 * Mots-clés et score SEO local (v0.677, Marketing lot 1) : plan de mots-clés tiré des données réelles de l'établissement,
 * suivi mois par mois des recherches Google (API Performance, relevées par la synchronisation Google) et score unique
 * fiche + mots-clés + activité + avis. Aucun appel à Google ici (lecture de l'instantané gardé), aucune IA payante.
 * Droits : `marketing.view` (voir), `marketing.manage` (choisir ses mots-clés). Chaque écriture est auditée.
 */
import { and, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { insightsEnd } from "@/lib/google/insights";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { countFigure, missingFigure, percentFigure } from "@/lib/reports/closing";
import { auditScore } from "@/lib/seo/rules";
import { CHOSEN_MAX, keywordPlan, localScore, type MonthKeywords } from "@/lib/seo/keyword-plan";
import { plainText } from "@/lib/seo/words";
import type { GoogleEstConfig } from "./google-connection";
import { READING_LATE_HOURS } from "./google-fiche";
import { getSeo, SeoError } from "./seo";

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Plan de mots-clés, suivi des recherches et score SEO local d'un établissement. */
export async function getKeywordPlan(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  origin: string | null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const seo = await getSeo(ctx, establishmentId, today, origin, dbx);
  const R = schema.reviews,
    G = schema.googlePosts,
    RC = schema.recipes;
  // 30 jours avec aujourd'hui, comme l'annonce le score.
  const since30 = addDays(today, -29);
  const [good, posts, dishes, [rev], [org]] = await Promise.all([
    dbx
      .select({ text: R.text })
      .from(R)
      .where(
        and(
          eq(R.organizationId, ctx.organizationId),
          eq(R.establishmentId, establishmentId),
          gte(R.rating, 4),
          gte(R.reviewedOn, addDays(today, -365)),
        ),
      )
      .orderBy(desc(R.reviewedOn))
      .limit(300),
    dbx
      .select({ summary: G.summary, at: G.scheduledFor })
      .from(G)
      .where(
        and(
          eq(G.organizationId, ctx.organizationId),
          eq(G.establishmentId, establishmentId),
          gte(G.scheduledFor, new Date(`${addDays(today, -27)}T00:00:00Z`)),
          inArray(G.status, ["planifie", "publishing", "publie"]),
          // Publiée puis retirée de Google : elle n'est plus sur la fiche.
          sql`${G.googleState} IS DISTINCT FROM 'DELETED'`,
        ),
      ),
    dbx
      .select({ name: RC.name })
      .from(RC)
      .where(
        and(
          eq(RC.organizationId, ctx.organizationId),
          isNull(RC.archivedAt),
          inArray(RC.course, ["entree", "plat", "dessert"]),
        ),
      )
      .limit(300),
    dbx
      .select({
        recent: sql<number>`count(*)::int`,
        replied: sql<number>`count(*) filter (where ${R.repliedAt} is not null)::int`,
      })
      .from(R)
      .where(
        and(
          eq(R.organizationId, ctx.organizationId),
          eq(R.establishmentId, establishmentId),
          gte(R.reviewedOn, since30),
        ),
      ),
    dbx
      .select({ isDemo: schema.organizations.isDemo })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, ctx.organizationId)),
  ]);
  const ins = seo.insights;
  const cfg = (seo.google?.publicConfig ?? {}) as GoogleEstConfig;
  const linked = !!cfg.locationName;
  const history: MonthKeywords[] = ins?.keywordHistory?.length
    ? ins.keywordHistory
    : ins?.keywordsMonth
      ? [{ month: ins.keywordsMonth, keywords: ins.keywords }]
      : [];
  const plan = keywordPlan({
    name: seo.establishment.name,
    city: seo.establishment.city,
    postalCode: seo.establishment.postalCode,
    cuisines: seo.input.cuisines,
    googleCategories: ins?.info?.categories ?? [],
    dishes: dishes.map((d) => d.name),
    goodReviews: good.map((g) => g.text ?? "").filter(Boolean),
    history,
    chosen: seo.input.keywords,
    description: ins?.info?.description ?? seo.input.description,
    recentPosts: posts.map((p) => p.summary),
  });
  const top = plan.main;
  const covered = top.filter((k) => k.status === "trouve" || k.inDescription || k.inPosts).length;
  const fiche = auditScore(seo.checks);
  const score = localScore({
    fiche,
    keywords: { covered, total: top.length },
    // Une actualité prévue plus tard aide le plan de mots-clés, pas l'activité des 28 derniers jours.
    posts28: posts.filter((p) => p.at < new Date(`${addDays(today, 1)}T00:00:00Z`)).length,
    reviews: { recent: rev?.recent ?? 0, replied: rev?.replied ?? 0 },
  });
  const isDemo = !!org?.isDemo;
  const period = { from: addDays(today, -27), to: today };
  const scoreFigure = percentFigure("seo.local_score", "Score SEO local", score.earned, score.total, {
    period,
    formula:
      "fiche complète (40) + mots-clés utilisés parmi les 10 principaux, ceux que vous avez choisis d'abord (20) + actualités Google sur 28 jours, objectif 4 (20) + avis des 30 derniers jours avec réponse (20) ; une partie sans donnée n'est pas comptée",
    status: "estimated",
    reliability: "medium",
    sources: [
      "Fiche Référencement et fiche Google (dernière lecture)",
      "Recherches Google de la fiche (API Performance)",
      "Actualités Google des 28 derniers jours",
      "Avis importés",
    ],
    isDemo,
    warnings: ["Contrôle de complétude et d'activité : ce n'est pas une position dans Google."],
  });
  const views = ins
    ? countFigure("seo.views_28", "Vues de la fiche Google (28 jours)", ins.last28.views, {
        period: { from: addDays(insightsEnd(ins), -27), to: insightsEnd(ins) },
        formula: "affichages de la fiche sur Google Maps et Google Recherche, ordinateur et mobile, 28 jours glissants",
        status: "estimated",
        reliability: "high",
        sources: ["Google Business Profile, API Performance"],
        isDemo,
        warnings:
          cfg.insightsError && Date.now() - Date.parse(ins.fetchedAt) > READING_LATE_HOURS * 3_600_000
            ? [`Google ne donne plus de nouveaux chiffres : ${cfg.insightsError}`]
            : [],
      })
    : missingFigure(
        "seo.views_28",
        "Vues de la fiche Google (28 jours)",
        "count",
        linked ? "Fiche Google reliée, chiffres pas encore lus." : "Fiche Google non reliée.",
        {
          period: { from: addDays(today, -28), to: addDays(today, -1) },
          formula: "affichages de la fiche sur Google Maps et Google Recherche, 28 jours glissants",
          sources: ["Google Business Profile, API Performance"],
          isDemo,
        },
      );
  return {
    establishment: seo.establishment,
    plan,
    score,
    scoreFigure,
    views,
    viewsPrev: ins ? ins.prev28.views : null,
    googleLinked: linked,
    /** Fiche reliée mais aucun chiffre encore lu : la raison donnée par Google, si elle est connue. */
    googlePending: linked && !ins ? { error: cfg.insightsError ?? null } : null,
    chosen: seo.input.keywords,
    chosenMax: CHOSEN_MAX,
  };
}

/** Ajoute ou retire un mot-clé choisi (fiche Référencement, 15 au plus). */
export async function setChosenKeyword(
  ctx: AccessContext,
  input: { establishmentId: string; keyword: string; on: boolean },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.manage");
  await requireEstablishment(ctx, input.establishmentId, dbx);
  const kw = input.keyword.replace(/\s+/g, " ").trim().toLocaleLowerCase("fr-FR");
  // La fiche Référencement accepte des mots plus courts (« bo ») : ils se retirent toujours d'ici.
  if (input.on && (kw.length < 3 || kw.length > 60)) throw new SeoError("Mot-clé : 3 à 60 caractères.");
  const sp = schema.seoProfiles;
  return dbx.transaction(async (tx) => {
    // Deux personnes sur la même fiche : la seconde repart de ce que la première a enregistré (C12-018).
    await unSeulGeste(tx, `fiche-seo:${input.establishmentId}`);
    const [cur] = await tx
      .select({ id: sp.id, keywords: sp.keywords })
      .from(sp)
      .where(and(eq(sp.organizationId, ctx.organizationId), eq(sp.establishmentId, input.establishmentId)));
    const list = cur?.keywords ?? [];
    const key = plainText(kw);
    const without = list.filter((k) => plainText(k) !== key);
    if (input.on && without.length >= CHOSEN_MAX)
      throw new SeoError(`${CHOSEN_MAX} mots-clés au plus : retirez-en un avant d'en ajouter un autre.`);
    const next = input.on ? [...without, kw] : without;
    if (next.length === list.length && next.every((k, n) => k === list[n])) return next;
    const [row] = cur
      ? await tx
          .update(sp)
          .set({ keywords: next, updatedBy: ctx.userId, updatedAt: new Date() })
          .where(eq(sp.id, cur.id))
          .returning({ id: sp.id })
      : await tx
          .insert(sp)
          .values({
            organizationId: ctx.organizationId,
            establishmentId: input.establishmentId,
            keywords: next,
            updatedBy: ctx.userId,
          })
          .returning({ id: sp.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: input.on ? "seo.keyword.add" : "seo.keyword.remove",
      entityType: "seo_profile",
      entityId: row!.id,
      after: { establishmentId: input.establishmentId, keyword: kw },
    });
    return next;
  });
}
