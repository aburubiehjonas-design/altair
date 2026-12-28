import { and, eq, ne, isNull, inArray } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { AUTOPUBLISH_CONFIRMATION } from "@/lib/google/publishing";
import { isCta, isHttpsUrl, slotsFor } from "@/lib/google-posts/rules";
import { addDaysIso, parisDay } from "@/lib/social/rules";
import { avantComme, writeAudit } from "@/lib/services/core/audit";
import { automationState } from "@/lib/services/steering/automation-state";
import { aiConnection } from "@/lib/services/steering/ai-budget";
import { requireEstablishment } from "@/lib/services/core/scope";
import {
  orgConnection,
  establishmentConnection,
  googleConfigured,
  isConnected,
  locationOf,
  type GoogleEstConfig,
} from "@/lib/services/marketing/google-connection";
import { fusionner } from "@/lib/web/saisie-fusion";
import {
  bool,
  hhmm,
  orgIsDemo,
  settingsRow,
  bookingUrl,
  liveBookingLink,
  DEFAULT_SETTINGS,
  dayTaken,
  slotsToPrepare,
  S,
  GooglePostError,
  P,
  SETTINGS_RHYTHM_CHANGED,
} from "@/lib/services/marketing/google-posts-commun";
import { activeCtx } from "@/lib/services/marketing/google-posts-brouillons";

const SOURCES = [
  "srcMenu",
  "srcEvents",
  "srcHours",
  "srcBestSellers",
  "srcSeasonal",
  "srcReviews",
  "srcPhotos",
] as const;

const JOUR = "Jour de la semaine invalide.";
const PAR_SEMAINE = "Entre 1 et 7 par semaine.";
const PREPARATION = "Préparation : entre 12 et 168 heures avant.";
const NOTE_MIN = "Note minimale : 4 ou 5.";
export const settingsSchema = z
  .object({
    enabled: bool,
    scheduleMode: z.enum(["weekdays", "per_week"], { message: "Rythme invalide." }),
    weekdays: z
      .array(z.coerce.number(JOUR).int(JOUR).min(1, JOUR).max(7, JOUR))
      .transform((a) => [...new Set(a)].sort()),
    perWeek: z.coerce.number(PAR_SEMAINE).int(PAR_SEMAINE).min(1, PAR_SEMAINE).max(7, PAR_SEMAINE),
    postTime: hhmm,
    leadHours: z.coerce
      .number(PREPARATION)
      .int("Préparation : nombre d'heures sans virgule.")
      .min(12, PREPARATION)
      .max(168, PREPARATION),
    srcMenu: bool,
    srcEvents: bool,
    srcHours: bool,
    srcBestSellers: bool,
    srcSeasonal: bool,
    srcReviews: bool,
    srcPhotos: bool,
    reviewMinRating: z.coerce.number(NOTE_MIN).int(NOTE_MIN).min(4, NOTE_MIN).max(5, NOTE_MIN),
    defaultCtaType: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || isCta(v), "Bouton d'action invalide."),
    defaultCtaUrl: z
      .string()
      .trim()
      .max(2000, "Adresse du bouton trop longue : 2 000 caractères au plus.")
      .optional()
      .nullable()
      .transform((v) => v || null),
    language: z.enum(["fr", "en"], { message: "Langue invalide." }).default("fr"),
  })
  // « Appeler » compose le téléphone de la fiche : l'adresse laissée dans le champ (lien « Réserver » proposé) ne compte pas.
  .transform((v) => (v.defaultCtaType === "CALL" ? { ...v, defaultCtaUrl: null } : v))
  .superRefine((v, c) => {
    if (v.scheduleMode === "weekdays" && !v.weekdays.length)
      c.addIssue({ code: "custom", message: "Choisissez au moins un jour." });
    // Rien de coché dans « Sources » : l'écran disait « enregistré » et aucune actualité ne se préparait jamais.
    if (v.enabled && !SOURCES.some((k) => v[k]))
      c.addIssue({
        code: "custom",
        message: "Cochez au moins une source : sans elle, ALTAIR n'a rien à raconter et ne prépare aucune actualité.",
      });
    // Une adresse est contrôlée même sans bouton choisi (C07-137) : sinon « javascript: » ou http:// resterait enregistré.
    if ((v.defaultCtaType || v.defaultCtaUrl) && v.defaultCtaType !== "CALL" && !isHttpsUrl(v.defaultCtaUrl))
      c.addIssue({ code: "custom", message: "Adresse du bouton invalide (https://… obligatoire)." });
  });
export type GooglePostSettingsInput = z.input<typeof settingsSchema>;

export interface GoogleAccessState {
  googleConfigured: boolean;
  googleConnected: boolean;
  location: string | null;
  locationTitle: string | null;
  apiError: string | null;
  emergencyStop: boolean;
  isDemo: boolean;
  aiReady: boolean;
}

/** État de la publication pour un établissement (bandeau honnête des pages). */
export async function accessState(
  organizationId: string,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<GoogleAccessState> {
  const org = await orgConnection(organizationId, dbx);
  const est = await establishmentConnection(organizationId, establishmentId, dbx);
  const ai = await aiConnection(organizationId, dbx);
  return {
    googleConfigured: googleConfigured(),
    googleConnected: isConnected(org),
    location: locationOf(est),
    locationTitle:
      est && est.status !== "disabled" ? (((est.publicConfig ?? {}) as GoogleEstConfig).title ?? null) : null,
    apiError: org?.status === "error" ? org.lastError : null,
    emergencyStop: (await automationState(organizationId, dbx)).paused,
    isDemo: await orgIsDemo(organizationId, dbx),
    aiReady: !!ai?.secretEnc && ai.status === "connected",
  };
}

/** Bandeau : peut-on publier, et sinon pourquoi (texte, lien). */
/** Restaurants qui ne peuvent pas publier, réunis par message : 12 restaurants montraient 12 fois la même alerte (C04-201). */
export function groupBlocked<T extends { name: string; r: { ready: boolean; text: string } }>(
  states: readonly T[],
): { first: T; who: string | null }[] {
  const byText = new Map<string, T[]>();
  for (const x of states) if (!x.r.ready) byText.set(x.r.text, [...(byText.get(x.r.text) ?? []), x]);
  return [...byText.values()].map((xs) => ({
    first: xs[0]!,
    who:
      states.length < 2
        ? null
        : xs.length === states.length
          ? "Tous les restaurants"
          : xs.map((x) => x.name).join(", "),
  }));
}

export function publishReadiness(s: GoogleAccessState): {
  ready: boolean;
  code: string;
  text: string;
  href: string | null;
} {
  if (s.isDemo)
    return { ready: false, code: "demo", text: "Démonstration : rien n'est publié sur Google.", href: null };
  if (s.emergencyStop)
    return {
      ready: false,
      code: "stop",
      text: "Arrêt d'urgence des automatisations actif : rien n'est publié tant qu'il dure.",
      href: null,
    };
  if (!s.googleConfigured)
    return {
      ready: false,
      code: "api",
      text: "Prêt, en attente de l'accès API Google : les actualités se préparent et se valident, mais rien n'est publié tant que Google n'a pas ouvert l'accès.",
      href: "/administration/connexions",
    };
  // Relié puis refusé par Google : la vraie raison, pas « compte non relié ».
  if (s.apiError) return { ready: false, code: "error", text: s.apiError, href: "/administration/connexions" };
  if (!s.googleConnected)
    return {
      ready: false,
      code: "account",
      text: "Compte Google non relié : reliez-le avec « Se connecter avec Google ».",
      href: "/administration/connexions",
    };
  if (!s.location)
    return {
      ready: false,
      code: "location",
      text: "Fiche Google non choisie pour cet établissement.",
      href: "/administration/connexions",
    };
  return {
    ready: true,
    code: "ready",
    text: "Google relié : les actualités validées partent à leur heure.",
    href: null,
  };
}

/**
 * Premier jour du rythme que la dernière préparation a laissé vide faute de donnée, sinon null. La source sans donnée est
 * ignorée, c'est voulu, mais la personne attendait une actualité qui ne venait pas, sans savoir pourquoi.
 */
async function jourSansSujet(r: typeof S.$inferSelect, now: Date, dbx: DB): Promise<string | null> {
  if (!r.enabled || !r.lastGeneratedAt) return null;
  const last = parisDay(r.lastGeneratedAt);
  // Dernière passe trop ancienne (arrêt d'urgence, accès fermé) : elle ne dit rien d'aujourd'hui.
  if (last < addDaysIso(parisDay(now), -1)) return null;
  for (const slot of slotsToPrepare(r, r.lastGeneratedAt))
    if (slot > now && !(await dayTaken(r.establishmentId, slot, dbx))) return parisDay(slot);
  return null;
}

/** Le même jour pour l'écran « Actualités Google », sans lire tous les réglages. */
export async function googlePostNothingToTell(
  ctx: AccessContext,
  establishmentId: string,
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<{ enabled: boolean; day: string | null }> {
  assertPermission(ctx, "reviews.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const r = await settingsRow(ctx.organizationId, establishmentId, dbx);
  if (!r?.enabled) return { enabled: false, day: null };
  const active = await activeCtx(r.updatedBy, ctx.organizationId, establishmentId, dbx);
  return { enabled: true, day: active ? await jourSansSujet(r, now, dbx) : null };
}

export async function getGooglePostSettings(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  now = new Date(),
) {
  assertPermission(ctx, "reviews.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const r = await settingsRow(ctx.organizationId, establishmentId, dbx);
  const state = await accessState(ctx.organizationId, establishmentId, dbx);
  const booking = await bookingUrl(ctx.organizationId, establishmentId, dbx);
  const author = r?.enabled ? await activeCtx(r.updatedBy, ctx.organizationId, establishmentId, dbx) : null;
  const values = r
    ? {
        enabled: r.enabled,
        scheduleMode: r.scheduleMode as "weekdays" | "per_week",
        weekdays: r.weekdays,
        perWeek: r.perWeek,
        postTime: r.postTime,
        leadHours: r.leadHours,
        srcMenu: r.srcMenu,
        srcEvents: r.srcEvents,
        srcHours: r.srcHours,
        srcBestSellers: r.srcBestSellers,
        srcSeasonal: r.srcSeasonal,
        srcReviews: r.srcReviews,
        srcPhotos: r.srcPhotos,
        reviewMinRating: r.reviewMinRating,
        defaultCtaType: r.defaultCtaType,
        defaultCtaUrl: await liveBookingLink(r.defaultCtaUrl, ctx.organizationId, establishmentId, dbx),
        language: r.language as "fr" | "en",
      }
    : { ...DEFAULT_SETTINGS, defaultCtaType: booking ? "BOOK" : null, defaultCtaUrl: booking };
  return {
    configured: !!r,
    ...values,
    /** Préparation active mais sans effet : la personne qui a enregistré les réglages n'a plus les droits. */
    preparationStopped: !!r?.enabled && !author,
    nothingFor: r && author ? await jourSansSujet(r, now, dbx) : null,
    autopublish: !!r?.autopublish,
    enabledAt: r?.enabledAt ?? null,
    pausedReason: r?.pausedReason ?? null,
    lastGeneratedAt: r?.lastGeneratedAt ?? null,
    bookingUrl: booking,
    state,
    readiness: publishReadiness(state),
  };
}

export async function saveGooglePostSettings(
  ctx: AccessContext,
  establishmentId: string,
  input: GooglePostSettingsInput,
  now = new Date(),
  dbx: DB = defaultDb,
  /** Champs que la personne n'a pas touchés : ils gardent la valeur enregistrée entre-temps par une autre personne. */
  untouched: ReadonlySet<string> = new Set(),
) {
  assertPermission(ctx, "reviews.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(S)
      .where(and(eq(S.establishmentId, establishmentId), eq(S.organizationId, ctx.organizationId)))
      .for("update");
    const parsed = settingsSchema.safeParse(
      before ? fusionner(input, before as Partial<typeof input>, untouched) : input,
    );
    if (!parsed.success) throw new GooglePostError(parsed.error.issues[0]?.message ?? "Réglages invalides.");
    const v = parsed.data;
    const weekdays = v.weekdays.length ? v.weekdays : DEFAULT_SETTINGS.weekdays;
    // Réglages changés : la préparation repasse dès la prochaine passe (lastGeneratedAt remis à zéro).
    const values = { ...v, weekdays, updatedBy: ctx.userId, updatedAt: now, lastGeneratedAt: null };
    // Lien de réservation renouvelé : l'écran montre déjà le nouveau, ce n'est pas un changement de la personne.
    const beforeUrl = await liveBookingLink(before?.defaultCtaUrl ?? null, ctx.organizationId, establishmentId, tx);
    await tx
      .insert(S)
      .values({ establishmentId, organizationId: ctx.organizationId, ...values })
      .onConflictDoUpdate({
        target: S.establishmentId,
        set: values,
        setWhere: eq(S.organizationId, ctx.organizationId),
      });
    // Actualités préparées par ALTAIR et jamais validées par une personne : elles suivent les réglages du moment.
    const unvalidated = and(
      eq(P.organizationId, ctx.organizationId),
      eq(P.establishmentId, establishmentId),
      ne(P.source, "manuel"),
      isNull(P.approvedBy),
      inArray(P.status, ["brouillon", "bloque", "planifie", "echec"]),
    );
    const pending = before
      ? await tx.select({ id: P.id, scheduledFor: P.scheduledFor, status: P.status }).from(P).where(unvalidated)
      : [];
    const cancel: string[] = [],
      toDraft: string[] = [];
    if (pending.length) {
      const rhythmChanged =
        before!.scheduleMode !== v.scheduleMode ||
        before!.postTime !== v.postTime ||
        before!.perWeek !== v.perWeek ||
        before!.weekdays.join(",") !== weekdays.join(",");
      const wanted = new Set(
        slotsFor(
          { scheduleMode: v.scheduleMode, weekdays, perWeek: v.perWeek, postTime: v.postTime },
          addDaysIso(parisDay(now), -2),
          21,
        ).map((d) => d.getTime()),
      );
      const contentChanged =
        before!.srcMenu !== v.srcMenu ||
        before!.srcEvents !== v.srcEvents ||
        before!.srcHours !== v.srcHours ||
        before!.srcBestSellers !== v.srcBestSellers ||
        before!.srcSeasonal !== v.srcSeasonal ||
        before!.srcReviews !== v.srcReviews ||
        before!.srcPhotos !== v.srcPhotos ||
        before!.reviewMinRating !== v.reviewMinRating ||
        before!.defaultCtaType !== v.defaultCtaType ||
        (before!.defaultCtaUrl !== v.defaultCtaUrl && beforeUrl !== v.defaultCtaUrl) ||
        before!.language !== v.language;
      for (const p of pending) {
        // Rythme changé : un créneau qui n'en fait plus partie est annulé (le nouveau rythme est préparé à la prochaine passe).
        if (rhythmChanged && !wanted.has(p.scheduledFor.getTime())) cancel.push(p.id);
        // Préparation coupée, ou sources, bouton ou langue changés : plus rien ne part sans la validation d'une personne.
        else if ((!v.enabled || contentChanged) && (p.status === "planifie" || p.status === "echec"))
          toDraft.push(p.id);
      }
      // La source est libérée (sourceKey vidé, index unique) : le même fait peut servir au créneau du nouveau rythme.
      if (cancel.length)
        await tx
          .update(P)
          .set({
            status: "annule",
            sourceKey: null,
            nextAttemptAt: null,
            lastError: SETTINGS_RHYTHM_CHANGED,
            updatedAt: now,
          })
          .where(and(unvalidated, inArray(P.id, cancel)));
      if (toDraft.length)
        await tx
          .update(P)
          .set({
            status: "brouillon",
            nextAttemptAt: null,
            lastError: v.enabled
              ? "Réglages des actualités modifiés : à valider."
              : "Préparation automatique désactivée : à valider.",
            updatedAt: now,
          })
          .where(and(unvalidated, inArray(P.id, toDraft)));
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "google_post.settings_save",
      entityType: "establishment",
      entityId: establishmentId,
      before: before ? avantComme({ ...before, defaultCtaUrl: beforeUrl }, v) : null,
      after: {
        ...v,
        weekdays,
        ...(cancel.length ? { cancelled: cancel.length } : {}),
        ...(toDraft.length ? { backToDraft: toDraft.length } : {}),
      },
    });
    return { cancelled: cancel.length, backToDraft: toDraft.length };
  });
}

/**
 * Publication automatique (désactivée par défaut). Activer : texte « PUBLIER AUTOMATIQUEMENT », organisation réelle, Google relié et
 * fiche choisie, réglages enregistrés. Désactiver : les actualités planifiées sans validation d'une personne redeviennent des brouillons.
 */
export async function setGooglePostAutopublish(
  ctx: AccessContext,
  establishmentId: string,
  on: boolean,
  confirmation: string | null,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(S)
      .where(and(eq(S.establishmentId, establishmentId), eq(S.organizationId, ctx.organizationId)))
      .for("update");
    let reverted = 0;
    if (on) {
      if ((confirmation ?? "").trim().toUpperCase() !== AUTOPUBLISH_CONFIRMATION)
        throw new GooglePostError(
          `Pour activer la publication automatique, tapez exactement « ${AUTOPUBLISH_CONFIRMATION} ».`,
        );
      if (await orgIsDemo(ctx.organizationId, tx))
        throw new GooglePostError("Organisation de démonstration : aucune publication sur Google.");
      if (!isConnected(await orgConnection(ctx.organizationId, tx)))
        throw new GooglePostError("Reliez d'abord le compte Google (Réglages › Connexions).");
      if (!locationOf(await establishmentConnection(ctx.organizationId, establishmentId, tx)))
        throw new GooglePostError("Choisissez d'abord la fiche Google de cet établissement (Réglages › Connexions).");
      if (!row) throw new GooglePostError("Enregistrez d'abord le rythme et les sources des actualités.");
      await tx
        .update(S)
        .set({
          autopublish: true,
          enabledBy: ctx.userId,
          enabledAt: now,
          confirmation: AUTOPUBLISH_CONFIRMATION,
          pausedReason: null,
          updatedAt: now,
        })
        .where(and(eq(S.establishmentId, establishmentId), eq(S.organizationId, ctx.organizationId)));
    } else {
      if (row)
        await tx
          .update(S)
          .set({
            autopublish: false,
            enabledBy: null,
            enabledAt: null,
            confirmation: null,
            pausedReason: null,
            updatedAt: now,
          })
          .where(and(eq(S.establishmentId, establishmentId), eq(S.organizationId, ctx.organizationId)));
      const r = await tx
        .update(P)
        .set({
          status: "brouillon",
          nextAttemptAt: null,
          lastError: "Publication automatique désactivée : à valider.",
          updatedAt: now,
        })
        .where(
          and(
            eq(P.organizationId, ctx.organizationId),
            eq(P.establishmentId, establishmentId),
            inArray(P.status, ["planifie", "echec"]),
            isNull(P.approvedBy),
          ),
        )
        .returning({ id: P.id });
      reverted = r.length;
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: on ? "google_post.autopublish_on" : "google_post.autopublish_off",
      entityType: "establishment",
      entityId: establishmentId,
      before: { autopublish: !!row?.autopublish },
      after: { autopublish: on, reverted },
    });
    return { autopublish: on, reverted };
  });
}
