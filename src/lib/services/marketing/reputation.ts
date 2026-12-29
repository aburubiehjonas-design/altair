/**
 * Réputation : avis clients saisis à la main ou importés (CSV), réponses préparées puis copiées sur la plateforme,
 * indicateurs (note moyenne, répartition, taux de réponse, avis négatifs en attente), lien et QR code « laisser un avis ».
 * Droits : `reviews.view` (lecture), `reviews.manage` (saisie, import, réponse, réglages).
 * Google (v0.132) : avis lus par API et réponses publiées automatiquement quand le porteur l'a activé (services google-business
 * et review-autopublish) ; l'accès à l'API Business Profile doit d'abord être accordé par Google (K-221).
 */
import { rangerParNom } from "@/lib/format/ordre";
import { trouveMots } from "@/lib/format/sans-accent";
import { REWRITTEN_DAYS, REWRITTEN_MARGIN_MIN } from "@/lib/reputation/avis-change";
import { and, desc, eq, gt, gte, inArray, isNotNull, isNull, lte, notInArray, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext, type Role } from "@/lib/auth/permissions";
import {
  IMMEDIATE_WINDOW_DAYS,
  REPLY_DELAY_DAYS,
  reviewAlertsEnabled,
  REVIEW_SOURCES,
  buildReplyDraft,
  signatureFor,
  establishmentReviewStats,
  findForbiddenWords,
  isReplyAction,
  isTheme,
  levelOf,
  monthlyRatings,
  parseReviewsCsv,
  reputationPeriod,
  reviewFingerprint,
  reviewStats,
  sourceLabel,
  themeStats,
  themesOf,
  themeTrend,
  type Level,
  type ReplyAction,
  type ReputationPeriodCode,
  type ReviewSource,
} from "@/lib/reputation/rules";
import {
  averageDaysFigure,
  countFigure,
  isIsoDay,
  percentFigure,
  ratingFigure,
  type FigureOpts,
} from "@/lib/reports/closing";
import { TAKEN_BY_PERSON } from "@/lib/reputation/reponse-annulee";
import { REVIEW_GONE, splitTranslation } from "@/lib/google/moderation";
import { todayParis } from "@/lib/web/scope";
import { apologyInstead, seriousTopics } from "@/lib/reputation/avis-grave";
import { checkAutoReply, draftLanguage } from "@/lib/reputation/reply-safety";
import { writeAudit } from "@/lib/services/core/audit";
import { automationState } from "@/lib/services/steering/automation-state";
import { reserverAvis } from "@/lib/services/marketing/avis-auto-commun";
import { replyKeywords } from "@/lib/services/marketing/reply-keywords";
import { notify } from "@/lib/services/core/feedback";
import {
  dispatchNotification,
  mailWanted,
  nightWait,
  settleNotifications,
} from "@/lib/services/core/notification-center";
import { activeMailConfig, enqueueMail } from "@/lib/services/core/mail";
import {
  isValidAssignee,
  reputationPolicyFor,
  reviewAssignees,
  reviewRecipients,
} from "@/lib/services/marketing/reputation-policy";
import { requireEstablishment, resolveEstablishmentScope } from "@/lib/services/core/scope";
import { establishmentConnection, googleReviewUri } from "@/lib/services/marketing/google-connection";
import { CHANGE_AVANT_SAISIE, versionTexte } from "@/lib/marketing/version-vue";
import { garder } from "@/lib/web/saisie-fusion";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { sansFichiers } from "@/lib/db/sans-fichiers";

export class ReviewError extends DomainError {}
const V = schema.reviews;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const httpsUrl = z
  .string()
  .trim()
  .max(500, "Lien trop long : 500 caractères au plus.")
  .optional()
  .nullable()
  .or(z.literal(""))
  .transform((v) => v || null)
  .refine((v) => v === null || /^https:\/\/[^\s]+$/i.test(v), "Lien invalide : il doit commencer par https://");

export const reviewSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  source: z.enum(REVIEW_SOURCES.map((s) => s.code) as [ReviewSource, ...ReviewSource[]], {
    message: "Plateforme invalide",
  }),
  reviewedOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
    .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année."),
  rating: z
    .union([z.number(), z.string()])
    .transform((v) => Number(v))
    .refine((v) => Number.isInteger(v) && v >= 1 && v <= 5, "Note invalide (1 à 5 étoiles)"),
  author: z
    .string()
    .trim()
    .max(120, "Nom du client trop long : 120 caractères au plus.")
    .optional()
    .nullable()
    .transform((v) => v || null),
  text: z
    .string()
    .trim()
    .max(5000, "Avis trop long : 5 000 caractères au plus.")
    .optional()
    .nullable()
    .transform((v) => v || null),
  url: httpsUrl,
});
export type ReviewInput = z.input<typeof reviewSchema>;

const avisIntrouvable = () => new ReviewError("Avis introuvable.", { code: "introuvable" });
async function load(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw avisIntrouvable();
  const [r] = await dbx
    .select()
    .from(V)
    .where(and(eq(V.id, id), eq(V.organizationId, ctx.organizationId)));
  if (!r) throw avisIntrouvable();
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return r;
}

export async function addReview(ctx: AccessContext, input: ReviewInput, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.manage");
  const v = reviewSchema.parse(input);
  if (v.reviewedOn > today) throw new ReviewError("La date de l'avis est dans le futur.");
  await requireEstablishment(ctx, v.establishmentId, dbx);
  const fingerprint = reviewFingerprint(v);
  return dbx.transaction(async (tx) => {
    const [r] = await tx
      .insert(V)
      .values({ organizationId: ctx.organizationId, ...v, fingerprint, createdBy: ctx.userId })
      .onConflictDoNothing()
      .returning();
    if (!r) throw new ReviewError("Cet avis est déjà enregistré.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.create",
      entityType: "review",
      entityId: r.id,
      after: { source: r.source, rating: r.rating, reviewedOn: r.reviewedOn },
    });
    const applied = await applyReviewRules(tx, ctx, v.establishmentId, [r], today, "single");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.rule",
      entityType: "review",
      entityId: r.id,
      after: {
        action: applied.actions.get(r.id) ?? null,
        notified: applied.notified,
        emailed: applied.emailed,
        assignedTo: applied.assignedTo,
      },
    });
    const [fresh] = await tx.select().from(V).where(eq(V.id, r.id));
    return fresh ?? r;
  });
}

/* ───────── Règles de réponse appliquées à l'enregistrement (v0.90, ADR-100) ───────── */

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Inserted = { id: string; rating: number; reviewedOn: string; source: string };
const ALERT_ROLES: Role[] = ["owner", "admin", "director"];
const minusDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/**
 * Ce que devient la réponse aux avis signalés par e-mail. « Elle part seule » n'est dit que si c'est vrai : note en
 * automatique, ni pause ni arrêt d'urgence, et rien dans l'avis qui la retienne (l'e-mail le disait d'une intoxication).
 */
async function replyNote(tx: Tx, organizationId: string, establishmentId: string, alerted: Inserted[]) {
  const T = schema.reviewAutopublish;
  const [ap] = await tx
    .select({ levels: T.levels, paused: T.pausedReason })
    .from(T)
    .where(and(eq(T.establishmentId, establishmentId), eq(T.organizationId, organizationId)));
  // La note de CES avis : une autre note en automatique ne dit rien de la réponse attendue ici.
  const planned =
    ap && !ap.paused && !(await automationState(organizationId, tx)).paused
      ? alerted.filter(
          (r) => r.source === "google" && !!ap.levels?.[levelOf(r.rating) as keyof typeof ap.levels]?.enabled,
        )
      : [];
  if (!planned.length)
    return "Aucune réponse n'est partie : préparez-la dans ALTAIR, puis publiez-la sur Google ou copiez-la sur la plateforme.";
  const texts = await tx
    .select({ rating: V.rating, text: V.text })
    .from(V)
    .where(
      and(
        eq(V.organizationId, organizationId),
        inArray(
          V.id,
          planned.map((r) => r.id),
        ),
      ),
    );
  const held = texts.filter((r) => {
    const { original, translation } = splitTranslation(r.text);
    return checkAutoReply({ rating: r.rating, text: original, translation }, "").hold.length > 0;
  }).length;
  if (!held)
    return "Les réponses à cette note partent seules sur Google : vérifiez dans ALTAIR la réponse prévue (modifiable ou annulable avant publication).";
  return alerted.length === 1
    ? "La réponse préparée ne part pas seule : cet avis demande votre relecture dans ALTAIR."
    : `${held > 1 ? `${held} de ces avis demandent` : "Un de ces avis demande"} votre relecture dans ALTAIR : la réponse préparée ne part pas seule.`;
}

/** Avis pas encore signalés dont le texte parle d'un sujet sensible. */
async function sensitiveReviews(tx: Tx, organizationId: string, ids: string[]) {
  if (!ids.length) return [];
  const rows = await tx
    .select({ id: V.id, rating: V.rating, text: V.text })
    .from(V)
    .where(and(eq(V.organizationId, organizationId), inArray(V.id, ids), isNull(V.alertedAt)));
  return rows.map((x) => ({ id: x.id, topics: seriousTopics(x.rating, x.text) })).filter((x) => x.topics.length);
}

/** Pose l'alerte et rend les avis qui n'en avaient pas encore : jamais deux alertes pour le même avis. */
async function markAlerted<T extends { id: string }>(tx: Tx, reviews: readonly T[]): Promise<T[]> {
  const marked = await tx
    .update(V)
    .set({ alertedAt: new Date() })
    .where(
      and(
        inArray(
          V.id,
          reviews.map((r) => r.id),
        ),
        isNull(V.alertedAt),
      ),
    )
    .returning({ id: V.id });
  return reviews.filter((r) => marked.some((m) => m.id === r.id));
}

function sensitiveMessage(hit: { id: string; topics: string[] }[], estName: string, listHref: string) {
  const topics = [...new Set(hit.flatMap((x) => x.topics))].join(", ");
  const one = hit.length === 1;
  const href = one ? `/reputation/${hit[0]!.id}` : listHref;
  return {
    notice: {
      kind: "avis_alerte",
      title: one ? `Avis sensible (${topics}) : ${estName}` : `${hit.length} avis sensibles : ${estName}`,
      body: `Sujet repéré dans le texte : ${topics}. Aucune réponse automatique n'est publiée : à lire et traiter vous-même.`,
      href,
    },
    mail: {
      title: one ? `Avis sensible à lire : ${estName}` : `${hit.length} avis sensibles à lire : ${estName}`,
      what: one
        ? `Un avis qui parle d'un sujet sensible vient d'être enregistré pour ${estName}.`
        : `${hit.length} avis qui parlent de sujets sensibles viennent d'être enregistrés pour ${estName}.`,
      href,
      note: "Aucune réponse automatique n'est publiée sur ce type d'avis : lisez-le et répondez vous-même.",
    },
  };
}

/** Règle de la note, recopiée sur chaque avis. */
async function markRules(
  tx: Tx,
  organizationId: string,
  actions: Map<string, ReplyAction>,
  rows: readonly Inserted[],
  actionFor: (rating: Inserted["rating"]) => ReplyAction,
) {
  const byAction = new Map<ReplyAction, string[]>();
  for (const r of rows) {
    const a = actionFor(r.rating);
    actions.set(r.id, a);
    byAction.set(a, [...(byAction.get(a) ?? []), r.id]);
  }
  for (const [a, ids] of byAction)
    await tx
      .update(V)
      .set({ ruleAction: a })
      .where(and(eq(V.organizationId, organizationId), inArray(V.id, ids)));
}

/**
 * Applique la règle de la note à des avis tout juste insérés (dans la transaction de saisie ou d'import) : action recopiée dans
 * `rule_action` ; pour un avis récent (moins de 7 jours), alerte immédiate (cloche aux propriétaires et à la direction, e-mail
 * si demandé, boîte active et organisation réelle) ou transmission (responsable désigné, sinon les gérants de l'établissement).
 * La personne qui saisit n'est pas prévenue elle-même (K-151) ; `actorId` null (synchronisation Google) : tout le monde est prévenu.
 * Rien n'est envoyé au client ; la publication automatique (v0.132) est décidée à part (review-autopublish).
 */
export async function applyReviewRules(
  tx: Tx,
  ctx: AccessContext,
  establishmentId: string,
  rows: Inserted[],
  today: string,
  mode: "single" | "import",
  opts: { actorId?: string | null } = {},
) {
  const actorId = opts.actorId === undefined ? ctx.userId : opts.actorId;
  const out = {
    actions: new Map<string, ReplyAction>(),
    notified: 0,
    emailed: 0,
    alerted: 0,
    /** Avis dits par une alerte : la réponse retenue du même avis n'en envoie pas une seconde (C16-299). */
    told: [] as string[],
    assigned: 0,
    assignedTo: null as string | null,
  };
  if (!rows.length) return out;
  const policy = (await reputationPolicyFor(ctx, [establishmentId], tx)).get(establishmentId)!;
  await markRules(
    tx,
    ctx.organizationId,
    out.actions,
    rows,
    (rating) => policy.levels[Number(levelOf(rating)) as Level].action,
  );
  if (!reviewAlertsEnabled()) return out;
  const since = minusDays(today, IMMEDIATE_WINDOW_DAYS);
  const recent = rows.filter((r) => r.reviewedOn >= since && r.reviewedOn <= today);
  const toAlert = recent.filter((r) => out.actions.get(r.id) === "alerte");
  const toPass = recent.filter((r) => out.actions.get(r.id) === "transmettre");
  // Sujet sensible (v0.698) : un avis qui parle d'hygiène, d'intoxication, d'allergie, de facturation… alerte tout de suite,
  // même si la règle de sa note ne le prévoit pas ; à toute note et dans toutes les langues (C21-233).
  const sensitive = await sensitiveReviews(
    tx,
    ctx.organizationId,
    recent.filter((r) => out.actions.get(r.id) !== "alerte").map((r) => r.id),
  );
  if (!toAlert.length && !toPass.length && !sensitive.length) return out;
  const [est] = await tx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, establishmentId));
  const estName = est?.name ?? "établissement";
  const label = (xs: Inserted[]) => (new Set(xs.map((x) => x.rating)).size === 1 ? `${xs[0]!.rating} ★` : "négatifs");
  const listHref = `/reputation?${new URLSearchParams({ e: establishmentId, f: "a_repondre" })}`;

  // E-mail : seulement si demandé, organisation réelle et boîte d'envoi active (sinon : cloche seulement).
  const mail = async (
    people: { id: string; email: string; displayName: string }[],
    m: { title: string; what: string; href: string; note: string },
  ): Promise<number> => {
    if (!policy.emailAlerts || !people.length || (await orgIsDemo(ctx.organizationId, tx))) return 0;
    const cfg = await activeMailConfig(ctx.organizationId, tx);
    if (!cfg) return 0;
    const wait = await nightWait(tx, ctx.organizationId, "avis_alerte");
    const wanted = await mailWanted(
      tx,
      ctx.organizationId,
      "avis_alerte",
      people.map((p) => p.id),
    );
    let sent = 0;
    for (const p of people.filter((x) => wanted.has(x.id))) {
      const ok = await enqueueMail(
        tx,
        ctx.organizationId,
        {
          kind: "avis_alerte",
          to: p.email,
          notBefore: wait(p.id),
          subject: m.title,
          text: `Bonjour ${p.displayName.split(" ")[0] ?? p.displayName},\n\n${m.what}\nÀ consulter et à traiter : ${cfg.appUrl}${m.href}\n\n${m.note}\n\nModifier vos réponses par note : ${cfg.appUrl}/reputation/reponses\nNe plus recevoir ces e-mails : ${cfg.appUrl}/notifications/preferences\n\n${cfg.senderName}`,
        },
        cfg,
      );
      if (ok) sent++;
    }
    return sent;
  };

  if (toAlert.length) {
    // Idempotent : une alerte n'est posée qu'une fois par avis.
    const alerted = await markAlerted(tx, toAlert);
    out.alerted = alerted.length;
    if (alerted.length) {
      const people = (await reviewRecipients(tx, ctx.organizationId, establishmentId, ALERT_ROLES)).filter(
        (p) => p.id !== actorId,
      );
      const one = alerted.length === 1 && mode === "single" ? alerted[0]! : null;
      const title = one
        ? `Avis ${one.rating} ★ reçu : ${estName}`
        : `${alerted.length} avis ${label(alerted)} ${alerted.length > 1 ? "importés" : "importé"} : ${estName}`;
      await notify(
        tx,
        ctx.organizationId,
        people.map((p) => p.id),
        {
          kind: "avis_alerte",
          title,
          body: one
            ? `${sourceLabel(one.source)} · ${ddmm(one.reviewedOn)} · alerte immédiate (règle ${one.rating} ★)`
            : "Alerte immédiate (règles de réponse) : avis récents à traiter.",
          href: one ? `/reputation/${one.id}` : listHref,
        },
      );
      out.notified += people.length;
      if (people.length) out.told.push(...alerted.map((r) => r.id));
      const publishNote = await replyNote(tx, ctx.organizationId, establishmentId, alerted);
      out.emailed += await mail(people, {
        title,
        // Minimisation : ni le texte de l'avis ni son auteur dans l'e-mail.
        what: one
          ? `Un avis ${one.rating} ★ (${sourceLabel(one.source)}, ${one.reviewedOn.split("-").reverse().join("/")}) vient d'être enregistré pour ${estName}.`
          : `${alerted.length} avis ${label(alerted)} récents viennent d'être importés pour ${estName}.`,
        href: one ? `/reputation/${one.id}` : listHref,
        note: publishNote,
      });
    }
  }

  if (sensitive.length) {
    const hit = await markAlerted(tx, sensitive);
    if (hit.length) {
      const people = (await reviewRecipients(tx, ctx.organizationId, establishmentId, ALERT_ROLES)).filter(
        (p) => p.id !== actorId,
      );
      const message = sensitiveMessage(hit, estName, listHref);
      await notify(
        tx,
        ctx.organizationId,
        people.map((p) => p.id),
        message.notice,
      );
      // Un 1 ★ « plat froid » envoyait un e-mail, une intoxication notée 2 ★ non. Le sujet repéré ne sort pas d'ALTAIR.
      out.emailed += await mail(people, message.mail);
      out.alerted += hit.length;
      if (people.length) out.told.push(...hit.map((x) => x.id));
      out.notified += people.length;
    }
  }

  if (toPass.length) {
    const target =
      policy.escalateTo && (await isValidAssignee(tx, ctx.organizationId, establishmentId, policy.escalateTo))
        ? policy.escalateTo
        : null;
    let people: string[];
    if (target) {
      const set = await tx
        .update(V)
        .set({ assignedTo: target, assignedAt: new Date(), assignedBy: null })
        .where(
          and(
            inArray(
              V.id,
              toPass.map((r) => r.id),
            ),
            isNull(V.assignedTo),
          ),
        )
        .returning({ id: V.id });
      out.assigned = set.length;
      out.assignedTo = set.length ? target : null;
      people = [target];
    } else {
      let managers = await reviewRecipients(tx, ctx.organizationId, establishmentId, ["manager"]);
      if (!managers.length)
        managers = await reviewRecipients(tx, ctx.organizationId, establishmentId, ["owner", "director"]);
      people = managers.map((m) => m.id);
    }
    people = people.filter((u) => u !== actorId);
    const one = toPass.length === 1 && mode === "single" ? toPass[0]! : null;
    await notify(tx, ctx.organizationId, people, {
      kind: "avis_transmis",
      title: one
        ? `Avis ${one.rating} ★ ${target ? "transmis" : "à prendre en charge"} : ${estName}`
        : `${toPass.length} avis ${label(toPass)} ${target ? "transmis" : "à prendre en charge"} : ${estName}`,
      body: one
        ? `${sourceLabel(one.source)} · ${ddmm(one.reviewedOn)} · ${target ? "transmis à vous" : "à prendre en charge"} (règle ${one.rating} ★)`
        : "Transmission (règles de réponse) : avis récents à traiter.",
      href: one ? `/reputation/${one.id}` : listHref,
    });
    out.notified += people.length;
  }
  return out;
}

/** Import d'un fichier : les lignes valides sont ajoutées, les doublons ignorés, les erreurs rendues ligne par ligne. */
export async function importReviews(
  ctx: AccessContext,
  establishmentId: string,
  content: string,
  defaultSource: string,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!REVIEW_SOURCES.some((s) => s.code === defaultSource)) throw new ReviewError("Plateforme invalide.");
  if (Buffer.byteLength(content, "utf8") > 2 * 1024 * 1024)
    throw new ReviewError("Fichier trop volumineux (2 Mo au plus).");
  const parsed = parseReviewsCsv(content, defaultSource as ReviewSource, today);
  if (!parsed.rows.length) return { added: 0, duplicates: 0, errors: parsed.errors };
  return dbx.transaction(async (tx) => {
    const inserted = await tx
      .insert(V)
      .values(
        parsed.rows.map((r) => ({
          organizationId: ctx.organizationId,
          establishmentId,
          source: r.source,
          reviewedOn: r.reviewedOn,
          rating: r.rating,
          author: r.author,
          text: r.text,
          fingerprint: reviewFingerprint(r),
          createdBy: ctx.userId,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: V.id, rating: V.rating, reviewedOn: V.reviewedOn, source: V.source });
    const applied = await applyReviewRules(tx, ctx, establishmentId, inserted, today, "import");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.import",
      entityType: "establishment",
      entityId: establishmentId,
      after: {
        added: inserted.length,
        lines: parsed.rows.length,
        errors: parsed.errors.length,
        alerted: applied.alerted,
        assigned: applied.assigned,
        notified: applied.notified,
        emailed: applied.emailed,
      },
    });
    return { added: inserted.length, duplicates: parsed.rows.length - inserted.length, errors: parsed.errors };
  });
}

const REPLY_MAX = 5000;
const NOTE_MAX = 2000;
/** Texte trop long : refusé avec ce qu'il y a à enlever. Avant, la fin était coupée et l'écran disait « enregistrée ». */
function withinLimit(text: string, max: number, what: string): string {
  const t = text.replace(/\r\n?/g, "\n").trim();
  if (t.length > max)
    throw new ReviewError(
      `${what} trop longue : ${t.length.toLocaleString("fr-FR")} caractères, ${max.toLocaleString("fr-FR")} au plus. Rien n'est enregistré, raccourcissez-la.`,
    );
  return t;
}

/**
 * Réponse publiée sur la plateforme (copiée depuis ALTAIR) : on la garde avec sa date. Vide = réponse retirée.
 * `vue` : empreinte de la réponse affichée ; celle qu'un collègue vient d'enregistrer n'est jamais remplacée sans être lue.
 */
export async function saveReply(
  ctx: AccessContext,
  id: string,
  replyText: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  vue = "",
) {
  assertPermission(ctx, "reviews.manage");
  const before = await load(ctx, id, dbx);
  const text = withinLimit(replyText, REPLY_MAX, "Réponse");
  if (text && text.length < 5) throw new ReviewError("Réponse trop courte.");
  // Rien à retirer : l'écran répondait « Réponse retirée » à une personne qui avait oublié d'écrire.
  if (!text && !before.repliedAt && !before.replyText)
    throw new ReviewError("La réponse est vide : écrivez-la avant de l'enregistrer.");
  if (text) {
    const words = (await reputationPolicyFor(ctx, [before.establishmentId], dbx)).get(
      before.establishmentId,
    )!.forbiddenWords;
    const bad = findForbiddenWords(text, words);
    if (bad.length)
      throw new ReviewError(`La réponse contient un mot interdit : « ${bad[0]} ». Modifiez-la avant de l'enregistrer.`);
  }
  await dbx.transaction(async (tx) => {
    if (!(await reserverAvis(tx, ctx.organizationId, [id])).size) throw avisIntrouvable();
    // Verrou sur la publication automatique de l'avis : une publication en cours chez Google n'est jamais court-circuitée en silence.
    const [pub] = await tx
      .select({ status: schema.reviewPublications.status })
      .from(schema.reviewPublications)
      .where(
        and(
          eq(schema.reviewPublications.reviewId, id),
          eq(schema.reviewPublications.organizationId, ctx.organizationId),
        ),
      )
      .for("update");
    if (pub?.status === "publishing")
      throw new ReviewError(
        "Une réponse automatique est en cours de publication sur Google : rechargez la page dans une minute.",
      );
    const [actuel] = await tx.select({ replyText: V.replyText }).from(V).where(eq(V.id, id)).for("update");
    if (vue && ![vue, versionTexte(text)].includes(versionTexte(actuel?.replyText ?? null)))
      throw new ReviewError(CHANGE_AVANT_SAISIE);
    await tx
      .update(V)
      .set({
        replyText: text || null,
        repliedAt: text ? (before.repliedAt ?? now) : null,
        repliedBy: text ? ctx.userId : null,
        replyOrigin: text ? "manuel" : null,
      })
      .where(eq(V.id, id));
    // Réponse saisie à la main : une publication automatique prévue est annulée (la réponse saisie n'est pas publiée sur Google, K-224).
    if (text)
      await tx
        .update(schema.reviewPublications)
        .set({ status: "cancelled", lastError: "Réponse saisie à la main.", nextAttemptAt: null, updatedAt: now })
        .where(
          and(
            eq(schema.reviewPublications.reviewId, id),
            eq(schema.reviewPublications.organizationId, ctx.organizationId),
            inArray(schema.reviewPublications.status, ["scheduled", "failed", "blocked"]),
          ),
        );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: text ? "review.reply" : "review.reply_removed",
      entityType: "review",
      entityId: id,
      before: { replied: !!before.repliedAt },
      after: { replied: !!text },
    });
  });
}

/** `vue` : empreinte de la note affichée ; celle qu'un collègue vient d'écrire n'est jamais remplacée sans être lue. */
export async function saveNote(ctx: AccessContext, id: string, note: string, dbx: DB = defaultDb, vue = "") {
  assertPermission(ctx, "reviews.manage");
  await load(ctx, id, dbx);
  const text = withinLimit(note, NOTE_MAX, "Note");
  await dbx.transaction(async (tx) => {
    if (!(await reserverAvis(tx, ctx.organizationId, [id])).size) throw avisIntrouvable();
    const [now] = await tx.select({ note: V.internalNote }).from(V).where(eq(V.id, id)).for("update");
    if (vue && ![vue, versionTexte(note)].includes(versionTexte(now?.note ?? null)))
      throw new ReviewError(CHANGE_AVANT_SAISIE);
    await tx
      .update(V)
      .set({ internalNote: text || null })
      .where(eq(V.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.note",
      entityType: "review",
      entityId: id,
    });
  });
}

export async function deleteReview(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.manage");
  const before = await load(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    // Déjà supprimé au même moment : rien de plus à faire, ni au journal.
    if (!(await reserverAvis(tx, ctx.organizationId, [id])).size) return;
    await tx.delete(V).where(eq(V.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.delete",
      entityType: "review",
      entityId: id,
      before,
    });
  });
}

export const REVIEW_FILTERS = ["a_repondre", "a_relire", "negatifs", "tous", "transmis"] as const;
export type ReviewFilter = (typeof REVIEW_FILTERS)[number];

/**
 * Avis Google qui attendent une personne : réponse ou correction retenue (1-2 ★, sensible, autre langue, mot interdit) ;
 * réponse que Google n'a pas prise et qui ne repartira plus seule (30 jours, hors avis supprimé) ; avis 1-2 ★ des 30
 * derniers jours sans réponse prévue ; réponse disparue de Google depuis moins de 7 jours ; avis tombé à 1-2 ★ après la réponse (même règle que `avisChange`). À joindre à un filtre d'organisation et d'établissement.
 */
export function needsPerson(today: string, now: Date) {
  const P = schema.reviewPublications;
  const monthAgo = new Date(Date.parse(`${today}T12:00:00Z`) - 30 * 86_400_000).toISOString().slice(0, 10);
  const publication = (where?: SQL) =>
    sql`EXISTS (SELECT 1 FROM ${P} WHERE ${and(eq(P.reviewId, V.id), eq(P.organizationId, V.organizationId), where)})`;
  return and(
    eq(V.source, "google"),
    or(
      // Correction retenue d'une réponse déjà en ligne : elle attend aussi une personne.
      publication(and(eq(P.status, "blocked"), or(isNull(V.replyText), isNotNull(P.replaces)))),
      publication(
        and(
          isNull(V.replyText),
          eq(P.status, "failed"),
          isNull(P.nextAttemptAt),
          gte(P.updatedAt, new Date(now.getTime() - 30 * 86_400_000)),
          sql`${P.lastError} IS DISTINCT FROM ${REVIEW_GONE}`,
        ),
      ),
      and(
        isNull(V.replyText),
        lte(V.rating, 2),
        gte(V.reviewedOn, monthAgo),
        sql`NOT ${publication(or(notInArray(P.status, ["cancelled", "skipped"]), eq(P.lastError, REVIEW_GONE)))}`,
      ),
      // Réponse d'ALTAIR disparue de Google : l'avis y est sans réponse alors qu'il compte ici comme répondu (C04-386).
      // Une semaine, comme une publication Instagram ou Facebook disparue : elle a pu être retirée exprès.
      and(
        isNotNull(V.replyText),
        publication(
          and(
            eq(P.status, "published"),
            eq(P.googleReplyState, "DELETED"),
            gte(P.updatedAt, new Date(now.getTime() - 7 * 86_400_000)),
            sql`${P.lastError} IS DISTINCT FROM ${REVIEW_GONE}`,
          ),
        ),
      ),
      and(
        isNotNull(V.replyText),
        lte(V.rating, 2),
        gte(V.externalUpdatedAt, new Date(now.getTime() - REWRITTEN_DAYS * 86_400_000)),
        sql`${V.externalUpdatedAt} > ${V.repliedAt} + make_interval(mins => ${REWRITTEN_MARGIN_MIN})`,
        // Correction déjà prévue : elle part toute seule.
        sql`NOT ${publication(inArray(P.status, ["scheduled", "publishing"]))}`,
      ),
    ),
  );
}

/** « Voir tout » : au plus ce nombre d'avis sur une page. */
export const REVIEWS_SHOW_ALL_MAX = 1000;

/** Avis visibles pour une sélection : organisation et établissements ouverts à la personne ; null sans établissement. */
async function reviewScope(ctx: AccessContext, selection: string, dbx: DB) {
  assertPermission(ctx, "reviews.view");
  const ests = await resolveEstablishmentScope(ctx, selection, dbx);
  return ests.length ? and(eq(V.organizationId, ctx.organizationId), inArray(V.establishmentId, ests)) : null;
}

/**
 * Avis de l'accueil « À faire », sans relire les textes (C10-056) : sans réponse et qu'une personne doit traiter, dont 1 ou 2
 * étoiles ; `alone`, réponses qui partiront seules (C04-391) ; `again`, avis déjà répondus qui en attendent une autre (C04-390).
 */
export async function unansweredReviews(
  ctx: AccessContext,
  selection: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  const scope = await reviewScope(ctx, selection, dbx);
  if (!scope) return { count: 0, low: 0, alone: 0, again: 0 };
  const P = schema.reviewPublications;
  // Prévue ou réessayée d'ici peu. En retard de plus d'un jour, elle ne part plus : la personne doit la voir.
  const leaves = sql`coalesce(${or(
    eq(P.status, "publishing"),
    and(
      or(eq(P.status, "scheduled"), and(eq(P.status, "failed"), isNotNull(P.nextAttemptAt))),
      sql`coalesce(${P.nextAttemptAt}, ${P.scheduledFor}) > ${new Date(now.getTime() - 86_400_000)}`,
    ),
  )}, false)`;
  // Avis supprimé chez Google : plus personne ne peut y répondre.
  const open = sql`${V.repliedAt} IS NULL AND ${P.lastError} IS DISTINCT FROM ${REVIEW_GONE}`;
  const [r] = await dbx
    .select({
      count: sql<number>`(count(*) filter (where ${open} AND NOT ${leaves}))::int`,
      low: sql<number>`(count(*) filter (where ${open} AND NOT ${leaves} AND ${V.rating} <= 2))::int`,
      alone: sql<number>`(count(*) filter (where ${open} AND ${leaves}))::int`,
      again: sql<number>`(count(*) filter (where ${V.repliedAt} IS NOT NULL AND ${needsPerson(todayParis(now), now)}))::int`,
    })
    .from(V)
    .leftJoin(P, and(eq(P.reviewId, V.id), eq(P.organizationId, V.organizationId)))
    .where(scope);
  return r!;
}

/** Note moyenne, nombre et retards : les chiffres de la page Avis, sans la liste ni les textes (C10-056). */
export async function reviewFigures(ctx: AccessContext, selection: string, today: string, dbx: DB = defaultDb) {
  const scope = await reviewScope(ctx, selection, dbx);
  return reviewStats(scope ? await reviewDates(scope, dbx) : [], today);
}
/** Avis supprimé chez Google : la relecture avant l'envoi l'a vu, plus personne ne peut y répondre (C04-392). */
const deletedOnGoogle = sql`EXISTS (SELECT 1 FROM ${schema.reviewPublications} WHERE ${and(
  eq(schema.reviewPublications.reviewId, V.id),
  eq(schema.reviewPublications.organizationId, V.organizationId),
  eq(schema.reviewPublications.lastError, REVIEW_GONE),
)})`;
const reviewDates = (scope: SQL | undefined, dbx: DB) =>
  dbx
    .select({
      rating: V.rating,
      reviewedOn: V.reviewedOn,
      repliedAt: V.repliedAt,
      source: V.source,
      gone: sql<boolean>`coalesce(${schema.reviewPublications.lastError} = ${REVIEW_GONE}, false)`,
    })
    .from(V)
    .leftJoin(
      schema.reviewPublications,
      and(eq(schema.reviewPublications.reviewId, V.id), eq(schema.reviewPublications.organizationId, V.organizationId)),
    )
    .where(scope);

/**
 * Avis du périmètre. Audit Marketing MK-10 (v0.583) : les chiffres sont calculés sur des colonnes légères (note, dates,
 * plateforme) et la page d'avis est tirée par la base (filtre, tri, limite, décalage) ; le texte n'est lu que pour la page
 * affichée et pour les thèmes des 12 derniers mois. Plus de plafond silencieux à 300 avis.
 */
export async function listReviews(
  ctx: AccessContext,
  opts: {
    selection: string | "all";
    filter?: ReviewFilter;
    source?: string;
    theme?: string;
    /** Mots cherchés dans le nom du client, son avis et la réponse, accents et majuscules ignorés. */
    q?: string;
    /** Page (1…) de `perPage` avis ; sans `perPage`, les 300 plus récents (accueil, tableau de bord). */
    page?: number;
    perPage?: number;
    /** « Voir tout » : jusqu'à REVIEWS_SHOW_ALL_MAX avis. */
    all?: boolean;
    /** false : la liste seule, sans relire tous les avis pour des chiffres que l'écran n'affiche pas (appli MARKETING). */
    statistics?: boolean;
  },
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.view");
  const ests = await resolveEstablishmentScope(ctx, opts.selection, dbx);
  const isDemo = await orgIsDemo(ctx.organizationId, dbx);
  if (!ests.length)
    return { rows: [], total: 0, stats: reviewStats([], today), themes: themeStats([]), themeTrend: [], isDemo };
  const scope = and(eq(V.organizationId, ctx.organizationId), inArray(V.establishmentId, ests));
  const yearAgo = new Date(Date.parse(`${today}T12:00:00Z`) - 365 * 86_400_000).toISOString().slice(0, 10);
  const [light, yearTexts] =
    opts.statistics === false
      ? [[], []]
      : await Promise.all([
          reviewDates(scope, dbx),
          dbx
            .select({ rating: V.rating, text: V.text, reviewedOn: V.reviewedOn })
            .from(V)
            .where(and(scope, sql`${V.reviewedOn} > ${yearAgo}`)),
        ]);
  const stats = reviewStats(light, today);
  const f = opts.filter ?? "tous";
  const theme = opts.theme && isTheme(opts.theme) ? opts.theme : null;
  const q = opts.q?.trim();
  const where = and(
    scope,
    f === "a_repondre"
      ? and(isNull(V.repliedAt), sql`NOT ${deletedOnGoogle}`)
      : f === "negatifs"
        ? lte(V.rating, 2)
        : f === "transmis"
          ? and(eq(V.assignedTo, ctx.userId), isNull(V.repliedAt), sql`NOT ${deletedOnGoogle}`)
          : f === "a_relire"
            ? needsPerson(today, new Date())
            : undefined,
    opts.source ? eq(V.source, opts.source) : undefined,
    // Même période que le nombre affiché à côté du thème (« 12 avis » puis 40 dans la liste).
    theme ? sql`${V.reviewedOn} > ${yearAgo}` : undefined,
  );
  const perPage = opts.all ? REVIEWS_SHOW_ALL_MAX : (opts.perPage ?? 300);
  // Dernière page vidée par les réponses qu'on vient d'envoyer : la nouvelle dernière page, jamais « Rien à traiter ».
  const offsetFor = (n: number) =>
    opts.all
      ? 0
      : (Math.min(Math.max(1, Math.floor(opts.page ?? 1)), Math.max(1, Math.ceil(n / perPage))) - 1) * perPage;
  const base = () =>
    dbx
      .select({ r: V, est: schema.establishments.name })
      .from(V)
      .innerJoin(schema.establishments, eq(schema.establishments.id, V.establishmentId))
      .where(where)
      .orderBy(desc(V.reviewedOn), desc(V.createdAt), desc(V.id));
  const enrich = (xs: { r: typeof V.$inferSelect; est: string }[]) =>
    xs.map(({ r, est }) => ({ ...r, establishmentName: est, themes: themesOf(r.text) }));
  let rows: ReturnType<typeof enrich>;
  let total: number;
  if (theme || q) {
    // Les thèmes viennent du texte (mots-clés) : filtrés ici, comme la recherche, sur les avis du filtre choisi.
    // La recherche d'abord : relire les thèmes de tous les avis coûtait plus d'une seconde sur 40 000 avis.
    const found = (await base()).filter(
      ({ r }) => !q || trouveMots(`${r.author ?? ""}\n${r.text ?? ""}\n${r.replyText ?? ""}`, q),
    );
    const matching = theme ? found.filter(({ r }) => themesOf(r.text).includes(theme)) : found;
    total = matching.length;
    rows = enrich(matching.slice(offsetFor(total), offsetFor(total) + perPage));
  } else {
    const [count] = await dbx
      .select({ n: sql<number>`count(*)::int` })
      .from(V)
      .where(where);
    total = count?.n ?? 0;
    rows = enrich(await base().limit(perPage).offset(offsetFor(total)));
  }
  return { rows, total, stats, themes: themeStats(yearTexts), themeTrend: themeTrend(yearTexts, today), isDemo };
}

export async function getReview(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.view");
  const r = await load(ctx, id, dbx);
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, r.establishmentId));
  const settings = await getSettings(ctx, r.establishmentId, dbx);
  const name = est?.name ?? "notre établissement";
  const policy = (await reputationPolicyFor(ctx, [r.establishmentId], dbx)).get(r.establishmentId)!;
  const level = policy.levels[Number(levelOf(r.rating)) as Level];
  // Même langue que la publication automatique : un avis en espagnol reçoit une proposition en espagnol.
  const { language, template } = draftLanguage(splitTranslation(r.text).original, level.template, policy.language);
  const built = buildReplyDraft(
    r,
    apologyInstead(r, {
      establishment: name,
      signature: signatureFor(settings.signature, name, language),
      action: level.action,
      template,
      keywords: await replyKeywords(ctx.organizationId, r.establishmentId, level.keywords, policy.forbiddenWords, dbx),
      tone: policy.tone,
      language,
      forbiddenWords: policy.forbiddenWords,
    }),
  );
  const [assignee] = r.assignedTo
    ? await dbx
        .select({ id: schema.users.id, name: schema.users.displayName })
        .from(schema.users)
        .where(eq(schema.users.id, r.assignedTo))
    : [];
  // Par qui et quand (C04-282) : gardés depuis toujours, affichés nulle part. Sans personne, c'est la règle automatique.
  const [by] =
    assignee && r.assignedBy && r.assignedBy !== assignee.id
      ? await dbx.select({ name: schema.users.displayName }).from(schema.users).where(eq(schema.users.id, r.assignedBy))
      : [];
  const gone = !!assignee && !r.repliedAt && (await assigneesGone(ctx, [r], dbx)).has(r.id);
  return {
    review: r,
    establishmentName: name,
    draft: built.text,
    draftBlocked: built.blocked,
    draftMethod: built.method,
    /** Règle enregistrée avec l'avis (sinon celle d'aujourd'hui) et action qui a servi au brouillon. */
    ruleAction: isReplyAction(r.ruleAction) ? r.ruleAction : null,
    action: level.action,
    tone: policy.tone,
    language,
    forbiddenWords: policy.forbiddenWords,
    /** `gone` : parti de l'équipe ou sans droit sur les avis de ce restaurant depuis la transmission. */
    assignee: assignee ? { ...assignee, gone, by: by?.name ?? null, at: r.assignedAt } : null,
    /** Assistant IA non branché sur les réponses (clé absente, K-152) : brouillons par modèle seulement. */
    aiActive: false as const,
  };
}

/**
 * Avis sans réponse transmis à une personne qui ne peut plus s'en occuper (partie, compte fermé, droit ou restaurant retiré ;
 * appli MARKETING, tour 60) : « Transmis » laissait croire que quelqu'un le suivait. Droits relus, rien n'est modifié.
 */
export async function assigneesGone(
  ctx: AccessContext,
  rows: readonly { id: string; establishmentId: string; assignedTo: string | null; repliedAt: Date | null }[],
  dbx: DB = defaultDb,
): Promise<Set<string>> {
  assertPermission(ctx, "reviews.view");
  const open = rows.filter((r) => r.assignedTo && !r.repliedAt);
  const able = new Map<string, boolean>();
  const gone = new Set<string>();
  for (const r of open) {
    const key = `${r.establishmentId}:${r.assignedTo}`;
    if (!able.has(key)) able.set(key, await isValidAssignee(dbx, ctx.organizationId, r.establishmentId, r.assignedTo!));
    if (!able.get(key)) gone.add(r.id);
  }
  return gone;
}

/** Transmettre un avis à un responsable (ou le reprendre soi-même : « Je m'en occupe ») ; null = retirer la transmission. */
export async function assignReview(
  ctx: AccessContext,
  id: string,
  userId: string | null,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  /** Responsable affiché au moment du geste (« » = personne) : un avis pris entre-temps par un collègue n'est pas repris sans le dire. */
  vu?: string,
) {
  assertPermission(ctx, "reviews.manage");
  const before = await load(ctx, id, dbx);
  if (userId !== null) {
    if (!isUuid(userId)) throw new ReviewError("Responsable invalide.");
    const ok = (await reviewAssignees(ctx, before.establishmentId, dbx)).some((a) => a.id === userId);
    if (!ok)
      throw new ReviewError("Responsable invalide : il doit pouvoir gérer les avis et accéder à cet établissement.");
  }
  return dbx.transaction(async (tx) => {
    if (!(await reserverAvis(tx, ctx.organizationId, [id])).size) throw avisIntrouvable();
    const [cur] = await tx
      .select({ to: V.assignedTo, name: schema.users.displayName })
      .from(V)
      .leftJoin(schema.users, eq(schema.users.id, V.assignedTo))
      .where(and(eq(V.id, id), eq(V.organizationId, ctx.organizationId)))
      .for("update", { of: V });
    // Déjà fait (double appui) : ni seconde notification, ni seconde ligne au journal.
    if (cur && cur.to === userId) return { stopped: false };
    if (vu !== undefined && cur && (cur.to ?? "") !== vu)
      throw new ReviewError(
        cur.to
          ? `${cur.name ?? "Un collègue"} s'occupe déjà de cet avis. Rechargez la page pour le voir.`
          : "La transmission de cet avis vient d'être retirée. Rechargez la page, puis choisissez.",
      );
    await tx
      .update(V)
      .set(
        userId
          ? { assignedTo: userId, assignedAt: now, assignedBy: ctx.userId }
          : { assignedTo: null, assignedAt: null, assignedBy: null },
      )
      .where(and(eq(V.id, id), eq(V.organizationId, ctx.organizationId)));
    // Une personne s'en charge : la réponse automatique encore en attente ne part pas à sa place (C04-294). Une réponse
    // écrite ou lancée par quelqu'un (`requestedBy`) garde son heure.
    const PB = schema.reviewPublications;
    const stopped = userId
      ? await tx
          .update(PB)
          .set({ status: "cancelled", nextAttemptAt: null, lastError: TAKEN_BY_PERSON, updatedAt: now })
          .where(
            and(
              eq(PB.reviewId, id),
              eq(PB.organizationId, ctx.organizationId),
              inArray(PB.status, ["scheduled", "failed"]),
              isNull(PB.requestedBy),
            ),
          )
          .returning({ id: PB.id })
      : [];
    // Changé de mains (C16-314) : « à prendre en charge » restait chez l'ancien responsable, et les deux répondaient.
    const href = `/reputation/${id}`;
    if (userId) await settleNotifications(tx, ctx.organizationId, { kinds: ["avis_repris"], href, userIds: [userId] });
    if (cur?.to && !before.repliedAt) {
      const unread = await settleNotifications(tx, ctx.organizationId, {
        kinds: ["avis_transmis"],
        href,
        userIds: [cur.to],
      });
      // Déjà lue : la personne a pu commencer sa réponse. Dans la cloche seulement.
      if (!unread && cur.to !== ctx.userId)
        await dispatchNotification(tx, ctx.organizationId, [cur.to], {
          category: "avis",
          kind: "avis_repris",
          title: `Avis ${before.rating} ★ : vous n'avez plus à y répondre`,
          body: `${sourceLabel(before.source)} · ${ddmm(before.reviewedOn)} · ${userId ? "un collègue s'en occupe" : "la transmission a été retirée"}`,
          href,
          stillAt: before.establishmentId,
          email: false,
          bellOnly: [cur.to],
        });
    }
    if (userId && userId !== ctx.userId) {
      const [est] = await tx
        .select({ name: schema.establishments.name })
        .from(schema.establishments)
        .where(eq(schema.establishments.id, before.establishmentId));
      await notify(tx, ctx.organizationId, [userId], {
        kind: "avis_transmis",
        title: `Avis ${before.rating} ★ transmis : ${est?.name ?? "établissement"}`,
        body: `${sourceLabel(before.source)} · ${ddmm(before.reviewedOn)} · à prendre en charge`,
        href,
        // Double appui déjà écarté plus haut : retirée puis rendue à la même personne, c'est une nouvelle demande.
        sansDoublon: true,
      });
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.assign",
      entityType: "review",
      entityId: id,
      before: { assignedTo: cur?.to ?? null },
      after: { assignedTo: userId, ...(stopped.length ? { autoReplyStopped: true } : {}) },
    });
    return { stopped: stopped.length > 0 };
  });
}

export async function getSettings(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [s] = await dbx
    .select(sansFichiers(schema.reputationSettings))
    .from(schema.reputationSettings)
    .where(eq(schema.reputationSettings.establishmentId, establishmentId));
  // Fiche Google reliée : son lien « laisser un avis » est repris tel quel (v0.303) ; le lien collé à la main sert sinon.
  const googleReviewUrl = googleReviewUri(await establishmentConnection(ctx.organizationId, establishmentId, dbx));
  return {
    reviewUrl: googleReviewUrl ?? s?.reviewUrl ?? null,
    googleReviewUrl,
    manualReviewUrl: s?.reviewUrl ?? null,
    signature: s?.signature ?? null,
  };
}

export async function saveSettings(
  ctx: AccessContext,
  establishmentId: string,
  input: {
    reviewUrl?: string | null;
    signature?: string | null;
    /** Champs que la personne n'a pas touchés : la valeur enregistrée entre-temps par un collègue est gardée. */
    inchanges?: ReadonlySet<string>;
  },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const saisie = z
    .object({
      reviewUrl: httpsUrl,
      signature: z
        .string()
        .trim()
        .max(200, "Signature trop longue : 200 caractères au plus.")
        .optional()
        .nullable()
        .transform((x) => x || null),
    })
    .parse(input);
  await dbx.transaction(async (tx) => {
    const T = schema.reputationSettings;
    const [cur] = await tx
      .select({ reviewUrl: T.reviewUrl, signature: T.signature })
      .from(T)
      .where(and(eq(T.establishmentId, establishmentId), eq(T.organizationId, ctx.organizationId)))
      .for("update");
    const v = garder(saisie, cur, input.inchanges ?? new Set());
    await tx
      .insert(schema.reputationSettings)
      .values({ establishmentId, organizationId: ctx.organizationId, ...v, updatedBy: ctx.userId })
      .onConflictDoUpdate({
        target: schema.reputationSettings.establishmentId,
        set: { ...v, updatedBy: ctx.userId, updatedAt: new Date() },
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.settings",
      entityType: "establishment",
      entityId: establishmentId,
      after: v,
    });
  });
}

/** Avis négatifs (1-2 étoiles) sans réponse depuis plus de 2 jours, pour les alertes (avec le responsable s'il a été transmis). */
export async function lateNegativeReviews(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  dbx: DB = defaultDb,
) {
  if (!establishmentIds.length) return [];
  const limit = new Date(Date.parse(`${today}T12:00:00Z`) - 2 * 86_400_000).toISOString().slice(0, 10);
  const U = alias(schema.users, "assignee");
  const rows = await dbx
    .select({
      id: V.id,
      establishmentId: V.establishmentId,
      rating: V.rating,
      source: V.source,
      author: V.author,
      reviewedOn: V.reviewedOn,
      assignedTo: V.assignedTo,
      repliedAt: V.repliedAt,
      assigneeName: U.displayName,
    })
    .from(V)
    .leftJoin(U, eq(U.id, V.assignedTo))
    .where(
      and(
        eq(V.organizationId, ctx.organizationId),
        inArray(V.establishmentId, establishmentIds),
        isNull(V.repliedAt),
        sql`${V.rating} <= 2`,
        sql`${V.reviewedOn} <= ${limit}`,
        sql`NOT ${deletedOnGoogle}`,
      ),
    )
    .orderBy(V.reviewedOn);
  const gone = rows.some((r) => r.assignedTo) ? await assigneesGone(ctx, rows, dbx) : new Set<string>();
  return rows.map((r) => ({ ...r, assigneeGone: gone.has(r.id) }));
}

/**
 * Avis à alerte immédiate (règle « alerte ») sans réponse et pas encore « en retard » (moins de 2 jours) : signalés dès le jour
 * même ; ensuite, lateNegativeReviews prend le relais (aucun doublon).
 */
export async function immediateReviewAlerts(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  dbx: DB = defaultDb,
) {
  if (!establishmentIds.length || !reviewAlertsEnabled()) return [];
  return dbx
    .select({
      id: V.id,
      establishmentId: V.establishmentId,
      rating: V.rating,
      source: V.source,
      author: V.author,
      reviewedOn: V.reviewedOn,
    })
    .from(V)
    .where(
      and(
        eq(V.organizationId, ctx.organizationId),
        inArray(V.establishmentId, establishmentIds),
        isNull(V.repliedAt),
        eq(V.ruleAction, "alerte"),
        gt(V.reviewedOn, minusDays(today, REPLY_DELAY_DAYS)),
        lte(V.reviewedOn, today),
      ),
    )
    .orderBy(desc(V.reviewedOn));
}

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

async function orgIsDemo(organizationId: string, dbx: DB) {
  const [o] = await dbx
    .select({ isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId));
  return !!o?.isDemo;
}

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
