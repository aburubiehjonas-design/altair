/**
 * Présence (v0.697, Marketing lot 2) : infos exactes partout, alertes, recommandations classées, copie entre établissements.
 *
 * - Google : fiche lue en direct (API Business Information, déjà utilisée par Visible partout), comparée à la fiche ALTAIR.
 * - Facebook : page reliée lue en direct (API Graph `/{page-id}`), mêmes comparaisons sauf l'adresse (non rendue par l'API).
 * - Autres sites : état vérifié par une personne dans Référencement (aucune API, aucune aspiration).
 * - Lundi à partir de 9 h : une notification par établissement relié s'il reste des informations importantes à corriger
 *   (une seule par semaine ; jamais pour une organisation de démonstration).
 * Droits : `marketing.view` (voir), `marketing.manage` (copier). Chaque écriture est auditée.
 */
import { chacun } from "@/lib/ops/chacun";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { loadAccessContext, organisationOuverte } from "@/lib/services/core/access";
import { membersWith } from "@/lib/services/core/notification-commun";
import { settleNotifications } from "@/lib/services/core/notification-center";
import { notify } from "@/lib/services/core/feedback";
import { addDaysIso } from "@/lib/reports/period";
import { percentFigure } from "@/lib/reports/closing";
import { alertSummary, isCopyField, presenceReport, type CopyField, type PresenceIssue } from "@/lib/seo/presence";
import type { MetaFetcher } from "@/lib/social/meta";
import { getVisibility } from "./visibility";
import { getFacebookPage, getMetaStatus } from "./social-connexion";
import { GOOGLE_LISTING_PROVIDER } from "./google-review-cleanup";
import { SeoError } from "./seo";

const META_PROVIDER = "meta";
const safe = (e: unknown) => (e instanceof Error && e.message ? e.message.slice(0, 200) : "Lecture impossible.");

/**
 * Tout est juste à la relecture : l'alerte du lundi s'efface tout de suite, elle restait jusqu'au lundi d'après (C04-474).
 * Google ou Facebook muet ne prouve rien.
 */
export async function presenceCorrigee(
  ctx: AccessContext,
  establishmentId: string,
  issues: readonly PresenceIssue[],
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (alertSummary(issues) || issues.some((x) => x.code.endsWith(".lecture"))) return 0;
  return settleNotifications(dbx, ctx.organizationId, {
    kinds: ["presence_a_corriger"],
    href: `/referencement/presence?e=${establishmentId}`,
  });
}

/** Rapport de présence d'un établissement (Google et Facebook lus en direct). */
export async function getPresence(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  origin: string | null,
  dbx: DB = defaultDb,
  metaFetcher?: MetaFetcher,
) {
  assertPermission(ctx, "marketing.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const meta = await getMetaStatus(ctx, establishmentId, dbx);
  const fbLinked = meta.state === "connected" && !!meta.pageId;
  // Lus l'un après l'autre, Google et Facebook muets faisaient attendre 40 secondes au lieu de 20 (C10-186).
  const [v, { page, fbError }] = await Promise.all([
    getVisibility(ctx, establishmentId, today, origin, dbx),
    fbLinked
      ? getFacebookPage(ctx, establishmentId, dbx, metaFetcher).then(
          (page) => ({ page, fbError: null }),
          (e: unknown) => ({ page: null, fbError: safe(e) }),
        )
      : { page: null, fbError: null },
  ]);
  const report = presenceReport({
    reference: v.reference,
    bookingOnly: v.bookingOnly,
    establishmentId,
    google: {
      linked: v.google.linked,
      error: v.google.error,
      fields: v.google.fields,
      description: v.googleFiche?.description ?? null,
      categories: v.googleFiche?.categories ?? 0,
    },
    facebook: {
      linked: fbLinked,
      error: fbError,
      page: page ? { about: page.about, phone: page.phone, website: page.website, hours: page.hours } : null,
    },
    sites: v.sites.map((s) => ({ code: s.code, label: s.label, check: s.check, url: s.url, checked: !!s.checkedAt })),
  });
  const [org] = await dbx
    .select({ isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  const earned = report.platforms.reduce((s, p) => s + p.earned, 0),
    total = report.platforms.reduce((s, p) => s + p.total, 0);
  const score = percentFigure("presence.score", "Infos exactes en ligne", earned, total, {
    period: { from: today, to: today },
    formula:
      "points des contrôles réussis ÷ points de tous les contrôles × 100 (Google et Facebook lus en direct, autres sites vérifiés par l'équipe ; 3 points téléphone, adresse, horaires)",
    status: "estimated",
    reliability: "medium",
    sources: [
      "Fiche Google (API Business Information)",
      "Page Facebook (API Graph)",
      "Vérifications dans Référencement",
    ],
    isDemo: !!org?.isDemo,
    missingReason: "Aucune plateforme reliée ni site vérifié.",
  });
  return { establishment: v.establishment, reference: v.reference, ...report, score };
}

/**
 * Copie des champs de la fiche Référencement d'un établissement vers un autre (même organisation). Nom, adresse et
 * téléphone ne se copient jamais. Rien n'est envoyé à Google ni à Facebook : chaque fiche s'enregistre sur sa page.
 */
export async function copyPresence(
  ctx: AccessContext,
  input: { from: string; to: string; fields: readonly string[] },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.manage");
  if (input.from === input.to) throw new SeoError("Choisissez un autre établissement que celui-ci.");
  const fields = [...new Set(input.fields)].filter(isCopyField) as CopyField[];
  if (!fields.length) throw new SeoError("Cochez au moins une information à copier.");
  await requireEstablishment(ctx, input.from, dbx);
  await requireEstablishment(ctx, input.to, dbx);
  const sp = schema.seoProfiles;
  const read = async (id: string, q: Pick<DB, "select"> = dbx) =>
    (
      await q
        .select()
        .from(sp)
        .where(and(eq(sp.organizationId, ctx.organizationId), eq(sp.establishmentId, id)))
    )[0] ?? null;
  const src = await read(input.from);
  if (!src) throw new SeoError("La fiche Référencement de l'établissement source est vide.");
  // Une information vide dans l'établissement source n'efface jamais celle de l'autre.
  const isEmpty = (v: unknown) =>
    v == null || v === "" || (typeof v === "object" && Object.values(v as object).every((x) => !x));
  const copied = fields.filter((f) => !isEmpty(src[f]));
  const skipped = fields.filter((f) => isEmpty(src[f]));
  if (!copied.length)
    throw new SeoError(
      "Rien à copier : ces informations sont vides dans la fiche Référencement de l'établissement source.",
    );
  const values = Object.fromEntries(copied.map((f) => [f, src[f]])) as Partial<typeof src>;
  return dbx.transaction(async (tx) => {
    // Deux personnes sur la même fiche : la seconde repart de ce que la première a enregistré (C12-018).
    await unSeulGeste(tx, `fiche-seo:${input.to}`);
    const cur = await read(input.to, tx);
    const [row] = cur
      ? await tx
          .update(sp)
          .set({ ...values, updatedBy: ctx.userId, updatedAt: new Date() })
          .where(eq(sp.id, cur.id))
          .returning({ id: sp.id })
      : await tx
          .insert(sp)
          .values({ organizationId: ctx.organizationId, establishmentId: input.to, ...values, updatedBy: ctx.userId })
          .returning({ id: sp.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "seo.profile.copy",
      entityType: "seo_profile",
      entityId: row!.id,
      after: { from: input.from, to: input.to, fields: copied },
    });
    return { copied, skipped };
  });
}

const parisParts = (now: Date) => {
  const p = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Paris",
    weekday: "short",
    hour: "2-digit",
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return { weekday: g("weekday"), hour: Number(g("hour")), day: `${g("year")}-${g("month")}-${g("day")}` };
};

/** Jours depuis le lundi où l'alerte de la semaine peut encore partir : le mercredi au plus tard. */
const JOURS_DE_LA_SEMAINE: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2 };

/** Dernier lundi relu, noté dans la connexion de l'établissement. */
const PRESENCE_LUE = "presenceLue";
/** Lecture en échec ce lundi : heure du prochain essai (le planificateur repasse tous les quarts d'heure). */
const retryAfter = new Map<string, number>();
/** Dernière erreur des restaurants qui attendent leur nouvel essai. */
const enPanne = new Map<string, unknown>();
const RETRY_MS = 3_600_000;

/**
 * Alerte du lundi (à partir de 9 h, Paris) : pour chaque établissement relié à Google ou Facebook d'une organisation réelle,
 * une notification « N informations à corriger en ligne » aux personnes qui gèrent le Marketing de cet établissement, si
 * des alertes importantes (poids ≥ 2) restent. Une seule par établissement et par semaine (lundi noté dans la
 * connexion). Lundi manqué, serveur arrêté ou Google muet : rattrapée le mardi ou le mercredi (C16-306). Tout est juste = une seule lecture ce jour-là, lecture en échec = nouvel essai une heure après. Lecture seule chez Google et Meta.
 */
export async function runPresenceAlerts(
  now: Date,
  dbx: DB = defaultDb,
  metaFetcher?: MetaFetcher,
): Promise<{ notified: number; checked: number }> {
  const t = parisParts(now);
  const late = JOURS_DE_LA_SEMAINE[t.weekday];
  if (late === undefined || t.hour < 9) return { notified: 0, checked: 0 };
  const monday = addDaysIso(t.day, -late);
  const IC = schema.integrationConnections;
  const rows = await dbx
    .selectDistinct({ organizationId: IC.organizationId, establishmentId: IC.establishmentId })
    .from(IC)
    .innerJoin(schema.organizations, eq(schema.organizations.id, IC.organizationId))
    .where(
      and(
        inArray(IC.provider, [GOOGLE_LISTING_PROVIDER, META_PROVIDER]),
        isNotNull(IC.establishmentId),
        eq(IC.status, "connected"),
        organisationOuverte(IC.organizationId),
        eq(schema.organizations.isDemo, false),
        // Rattrapage : un restaurant déjà suivi. Relié mardi, il attend son premier lundi.
        late ? sql`${IC.publicConfig} ->> ${PRESENCE_LUE} < ${monday}` : undefined,
      ),
    );
  let notified = 0,
    checked = 0;
  const suite = chacun("présence en ligne du lundi");
  for (const r of rows) {
    const est = r.establishmentId!;
    if (now.getTime() < (retryAfter.get(est) ?? 0)) {
      // Toujours en panne : redit à chaque passe, sinon la supervision croirait le problème réglé avant le nouvel essai.
      const e = enPanne.get(est);
      if (e) suite.rater(`établissement ${est}, nouvel essai plus tard`, e);
      continue;
    }
    const href = `/referencement/presence?e=${est}`;
    const listings = and(
      eq(IC.organizationId, r.organizationId),
      eq(IC.establishmentId, est),
      inArray(IC.provider, [GOOGLE_LISTING_PROVIDER, META_PROVIDER]),
    );
    // Noté avec la connexion (C16-193) : une alerte effacée de la cloche, puis une mise en ligne le lundi, la renvoyait.
    const [already] = await dbx
      .select({ id: IC.id })
      .from(IC)
      .where(and(listings, sql`${IC.publicConfig} ->> ${PRESENCE_LUE} >= ${monday}`))
      .limit(1);
    if (already) continue;
    const to = await membersWith(dbx, r.organizationId, "marketing.manage", est);
    if (!to.length) continue;
    const ctx = await loadAccessContext(to[0]!, r.organizationId, dbx);
    if (!ctx) continue;
    try {
      checked++;
      retryAfter.set(est, now.getTime() + RETRY_MS);
      const p = await getPresence(ctx, est, t.day, null, dbx, metaFetcher);
      enPanne.delete(est);
      const s = alertSummary(p.issues);
      // Google ou Facebook n'a pas répondu et rien à dire : l'établissement est relu une heure plus tard.
      if (!s && p.issues.some((x) => x.code.endsWith(".lecture"))) continue;
      await dbx.transaction(async (tx) => {
        // L'alerte des lundis d'avant (C16-135) : corrigée, ou redite par la nouvelle. Une lecture en panne ne prouve rien.
        await settleNotifications(tx, r.organizationId, { kinds: ["presence_a_corriger"], href });
        if (s)
          await notify(tx, r.organizationId, to, { kind: "presence_a_corriger", title: s.title, body: s.body, href });
        await tx
          .update(IC)
          .set({
            publicConfig: sql`coalesce(${IC.publicConfig}, '{}'::jsonb) || ${JSON.stringify({ [PRESENCE_LUE]: t.day })}::jsonb`,
          })
          .where(listings);
      });
      if (s) notified++;
    } catch (e) {
      enPanne.set(est, e);
      suite.rater(`établissement ${est}`, e);
    }
  }
  suite.conclure();
  return { notified, checked };
}
