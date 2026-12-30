/**
 * Publications automatiques sur Instagram et Facebook (v0.2510), sur le modèle des actualités Google : des jours et une heure,
 * des sources réelles (Mes photos, fermetures, plats les plus vendus, moments de l'année, beaux avis), le même texte préparé
 * par les modèles d'ALTAIR, et toujours une photo du restaurant (Instagram n'accepte pas de texte seul).
 *
 * - Interrupteur `auto_photos`, coupé par défaut. Avec validation (par défaut) : la publication attend une personne.
 * - Sans validation : elle part seule à son heure. Restent toujours à relire : un avis client, un texte avec un mot interdit,
 *   et tout ce qui se prépare quand Facebook n'est pas relié ou que la personne qui a réglé n'a plus ses droits.
 * - Préparée au plus deux jours avant, une par jour au plus, jamais en démonstration ni pendant l'arrêt d'urgence.
 * Droits : `marketing.view` (voir), `marketing.manage` (régler). Chaque écriture est auditée.
 */
import { chacun } from "@/lib/ops/chacun";
import { PHOTO_LIBRARY_MAX } from "@/lib/social/photo-order";
import { ALCOHOL_HOLD, mentionsAlcohol } from "@/lib/marketing/alcohol";
import { randomBytes } from "node:crypto";
import { and, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { assertPermission, canAccessEstablishment, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import {
  photoSubject,
  pickSource,
  preparedTurn,
  slotsFor,
  templateDraft,
  type PostFacts,
} from "@/lib/google-posts/rules";
import { findForbiddenWords } from "@/lib/reputation/rules";
import { loadAccessContext, moduleOuvert } from "@/lib/services/core/access";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { notify } from "@/lib/services/core/feedback";
import { settleNotifications } from "@/lib/services/core/notification-center";
import { requireEstablishment } from "@/lib/services/core/scope";
import {
  estInfo,
  gatherCommonFacts,
  menuDrinks,
  namesAnotherPlace,
  noVisitOn,
} from "@/lib/services/marketing/post-facts";
import { reputationPolicyFor } from "@/lib/services/marketing/reputation-policy";
import { tellsPhoto, toldByHand } from "@/lib/social/deja-dit";
import { encoreVisible, socialByHand } from "@/lib/services/marketing/deja-annonce";
import { DEFAULT_SOCIAL_SETTINGS } from "@/lib/services/marketing/social-reglages";
import { stillToApprove } from "@/lib/services/marketing/social-suivi";
import { SocialError } from "@/lib/services/marketing/social-commun";
import { activeConnection, metaLinked } from "@/lib/services/marketing/social-connexion";
import { marketingManagers } from "@/lib/services/marketing/social-envoi";
import { photosCoupees } from "@/lib/services/marketing/photos-coupees";
import { socialPhotoQueue, toJpeg } from "@/lib/services/marketing/social-images";
import { automationState } from "@/lib/services/steering/automation-state";
import {
  addDaysIso,
  captionProblems,
  isHHMM,
  isNetwork,
  parisDay,
  parisInstant,
  parseHashtags,
  withHashtags,
  type SocialSource,
  type SocialStatus,
} from "@/lib/social/rules";

const S = schema.socialSettings,
  P = schema.socialPosts,
  M = schema.mediaAssets;
type Settings = typeof S.$inferSelect;

/** Heures d'avance d'une publication préparée : le temps de la voir dans le calendrier et de l'écarter. */
export const LEAD_HOURS = 48;
/** Photos essayées : dix fichiers illisibles en tête arrêtaient tout (C12-093). */
const PHOTOS_ESSAYEES = 60;
/** Origines préparées par ALTAIR seul (ni la main d'une personne, ni une campagne du groupe). */
const AUTO_SOURCES: readonly SocialSource[] = ["photo", "fermeture", "meilleures_ventes", "saison", "avis"];
const SOURCE_KEYS = ["srcPhotos", "srcClosures", "srcBestSellers", "srcSeasonal", "srcReviews"] as const;
const SWITCH_OF: Partial<Record<SocialSource, (typeof SOURCE_KEYS)[number]>> = {
  photo: "srcPhotos",
  fermeture: "srcClosures",
  meilleures_ventes: "srcBestSellers",
  saison: "srcSeasonal",
  avis: "srcReviews",
};
/** Même origine des deux côtés : la fermeture s'appelle « horaires » dans les faits partagés avec Google. */
const sourceOf = (s: PostFacts["source"]) => (s === "horaires" ? "fermeture" : s) as SocialSource;
const factSourceOf = (s: string) => (s === "fermeture" ? "horaires" : s);

/* ──────────────── Réglages ──────────────── */

export const autoSchema = z
  .object({
    enabled: z.boolean(),
    networks: z
      .array(z.string())
      .transform((a) => [...new Set(a)])
      .refine((a) => a.length > 0 && a.every(isNetwork), "Choisissez au moins un réseau."),
    mode: z.enum(["weekdays", "per_week"], { message: "Rythme invalide." }),
    weekdays: z.array(z.coerce.number().int().min(1).max(7)).transform((a) => [...new Set(a)].sort()),
    perWeek: z.coerce.number().int().min(1, "Entre 1 et 7 par semaine.").max(7, "Entre 1 et 7 par semaine."),
    time: z.string().trim().refine(isHHMM, "Heure incomplète : écrivez-la comme 12:00."),
    srcPhotos: z.boolean(),
    srcClosures: z.boolean(),
    srcBestSellers: z.boolean(),
    srcSeasonal: z.boolean(),
    srcReviews: z.boolean(),
    requireApproval: z.boolean(),
  })
  .superRefine((v, c) => {
    if (v.mode === "weekdays" && !v.weekdays.length)
      c.addIssue({ code: "custom", message: "Choisissez au moins un jour." });
    if (!SOURCE_KEYS.some((k) => v[k]))
      c.addIssue({ code: "custom", message: "Choisissez au moins une source : photos, fermetures, plats…" });
  });
export type SocialAutoInput = z.input<typeof autoSchema>;
export type SocialAuto = z.output<typeof autoSchema>;

const valuesOf = (r: Settings | undefined): SocialAuto => ({
  enabled: r?.autoPhotos ?? false,
  networks: r?.autoNetworks ?? ["instagram", "facebook"],
  mode: r?.autoWeekdays.length ? "weekdays" : "per_week",
  weekdays: r?.autoWeekdays ?? [],
  perWeek: r?.photosPerWeek ?? DEFAULT_SOCIAL_SETTINGS.photosPerWeek,
  time: r?.photoTime ?? DEFAULT_SOCIAL_SETTINGS.photoTime,
  srcPhotos: r?.srcPhotos ?? true,
  srcClosures: r?.srcClosures ?? true,
  srcBestSellers: r?.srcBestSellers ?? true,
  srcSeasonal: r?.srcSeasonal ?? true,
  srcReviews: r?.srcReviews ?? false,
  requireApproval: r?.requireApproval ?? true,
});
const rhythm = (v: SocialAuto) => ({
  scheduleMode: v.mode,
  weekdays: v.weekdays,
  perWeek: v.perWeek,
  postTime: v.time,
});

async function settingsRow(organizationId: string, establishmentId: string, dbx: DB) {
  const [r] = await dbx
    .select()
    .from(S)
    .where(and(eq(S.establishmentId, establishmentId), eq(S.organizationId, organizationId)));
  return r;
}

export async function getSocialAuto(
  ctx: AccessContext,
  establishmentId: string,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const row = await settingsRow(ctx.organizationId, e.id, dbx);
  const v = valuesOf(row);
  const [linked, state, photos, elsewhere, forced] = await Promise.all([
    metaLinked(ctx.organizationId, e.id, dbx),
    automationState(ctx.organizationId, dbx),
    socialPhotoQueue(ctx.organizationId, e.id, dbx, PHOTO_LIBRARY_MAX),
    namesAnotherPlace(ctx.organizationId, e.id, dbx),
    approvalForced(row, dbx),
  ]);
  const cut = await photosCoupees(
    ctx.organizationId,
    photos.map((p) => p.id),
    dbx,
  );
  return {
    ...v,
    linked,
    paused: state.paused,
    /** Au moins une photo qu'ALTAIR peut prendre seul : celles d'un autre restaurant ne comptent pas (C21-288). */
    hasPhoto: photos.some((p) => !cut.has(p.id) && !elsewhere(p.title)),
    /** « Part sans validation » est coché, mais plus rien ne part seul : l'auteur des réglages n'a plus accès (C04-357). Compte non relié : dit à part. */
    approvalForced: linked && forced,
    /** Prochain créneau du rythme enregistré, ou null si rien n'est actif. */
    next: v.enabled ? (slotsFor(rhythm(v), parisDay(now), 9).find((d) => d > now) ?? null) : null,
  };
}

/**
 * Enregistre le rythme, les sources et qui valide. Ce qu'ALTAIR avait préparé et que personne n'a validé suit les nouveaux
 * réglages : écarté s'il n'en fait plus partie, remis « à valider » si la validation est demandée.
 */
export async function saveSocialAuto(
  ctx: AccessContext,
  establishmentId: string,
  input: SocialAutoInput,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.manage");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const parsed = autoSchema.safeParse(input);
  if (!parsed.success) throw new SocialError(parsed.error.issues[0]?.message ?? "Réglages invalides.");
  const v = parsed.data;
  const values = {
    autoPhotos: v.enabled,
    autoNetworks: v.networks,
    autoWeekdays: v.mode === "weekdays" ? v.weekdays : [],
    photosPerWeek: v.perWeek,
    photoTime: v.time,
    srcPhotos: v.srcPhotos,
    srcClosures: v.srcClosures,
    srcBestSellers: v.srcBestSellers,
    srcSeasonal: v.srcSeasonal,
    srcReviews: v.srcReviews,
    requireApproval: v.requireApproval,
    updatedBy: ctx.userId,
    updatedAt: now,
  };
  return dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `reseaux-reglages:${e.id}`);
    const before = valuesOf(await settingsRow(ctx.organizationId, e.id, tx as unknown as DB));
    await tx
      .insert(S)
      .values({ establishmentId: e.id, organizationId: ctx.organizationId, ...values })
      .onConflictDoUpdate({
        target: S.establishmentId,
        set: values,
        setWhere: eq(S.organizationId, ctx.organizationId),
      });
    const mine = and(
      eq(P.organizationId, ctx.organizationId),
      eq(P.establishmentId, e.id),
      inArray(P.source, [...AUTO_SOURCES]),
      isNull(P.approvedBy),
      inArray(P.status, ["a_valider", "planifie"]),
      gt(P.scheduledAt, now),
      // Déjà parue ou en route sur un réseau : on n'y touche plus.
      sql`${P.external} = '{}'::jsonb`,
    );
    const pending = await tx.select({ id: P.id, source: P.source, at: P.scheduledAt }).from(P).where(mine);
    // Rythme inchangé : une publication déplacée à la main garde sa date.
    const sameRhythm = JSON.stringify(rhythm(before)) === JSON.stringify(rhythm(v));
    const wanted = new Set(slotsFor(rhythm(v), parisDay(now), 9).map((d) => d.getTime()));
    const cancel = pending
      .filter((p) => {
        const k = SWITCH_OF[p.source as SocialSource];
        return !v.enabled || (!sameRhythm && !wanted.has(p.at.getTime())) || (k !== undefined && !v[k]);
      })
      .map((p) => p.id);
    // Origine libérée (sourceKey vidé) : le même fait peut servir au créneau du nouveau rythme.
    if (cancel.length)
      await tx
        .update(P)
        .set({ status: "annule", sourceKey: null, lastError: null, updatedAt: now })
        .where(and(mine, inArray(P.id, cancel)));
    if (pending.length > cancel.length)
      await tx
        .update(P)
        .set({
          networks: v.networks,
          ...(v.requireApproval ? { status: "a_valider", approvedAt: null } : {}),
          updatedAt: now,
        })
        .where(mine);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "social.auto_save",
      entityType: "establishment",
      entityId: e.id,
      before,
      after: { ...v, cancelled: cancel.length },
    });
    return { cancelled: cancel.length };
  });
}

/* ──────────────── Préparation (planificateur) ──────────────── */

/** La personne qui a enregistré les réglages, si elle peut encore gérer le marketing de l'établissement. */
async function preparerCtx(st: Settings, dbx: DB): Promise<AccessContext | null> {
  if (!st.updatedBy) return null;
  const [u] = await dbx
    .select({ disabledAt: schema.users.disabledAt })
    .from(schema.users)
    .where(eq(schema.users.id, st.updatedBy));
  if (!u || u.disabledAt) return null;
  const ctx = await loadAccessContext(st.updatedBy, st.organizationId, dbx);
  return ctx && hasPermission(ctx, "marketing.manage") && canAccessEstablishment(ctx, st.establishmentId) ? ctx : null;
}

/** Les publications devaient partir seules ; sans leur auteur, chacune attend un accord que personne ne sait devoir donner. */
const approvalForced = async (st: Settings | undefined, dbx: DB) =>
  !!st?.autoPhotos && !st.requireApproval && !(await preparerCtx(st, dbx));

/** Première photo lisible de la file (jamais publiée d'abord), ou null. `skip` : titres à laisser passer. */
async function nextPhoto(st: Settings, dbx: DB, skip?: (title: string | null) => boolean) {
  const elsewhere = await namesAnotherPlace(st.organizationId, st.establishmentId, dbx);
  const all = await socialPhotoQueue(st.organizationId, st.establishmentId, dbx, PHOTO_LIBRARY_MAX);
  // Écartées avant la limite : nombreuses en tête de file, elles arrêtaient toute la préparation (C04-470).
  const cut = await photosCoupees(
    st.organizationId,
    all.map((ph) => ph.id),
    dbx,
  );
  const queue = all.filter((ph) => !cut.has(ph.id) && !elsewhere(ph.title) && !skip?.(ph.title));
  for (const ph of queue.slice(0, PHOTOS_ESSAYEES)) {
    const [m] = await dbx.select({ data: M.data, mime: M.mime }).from(M).where(eq(M.id, ph.id));
    if (m && (await toJpeg(m.data, m.mime))) return ph;
  }
  return null;
}

/** Une passe pour les établissements où la préparation est active. Rend le nombre de publications créées. */
export async function generateAutoPosts(now = new Date(), dbx: DB = defaultDb): Promise<number> {
  const O = schema.organizations;
  const list = await dbx
    .select({ s: S })
    .from(S)
    .innerJoin(O, eq(O.id, S.organizationId))
    .where(
      // Compte de l'auteur supprimé : on prépare quand même, à valider, comme pour un auteur parti (C04-357).
      and(eq(O.isDemo, false), moduleOuvert(S.organizationId, "marketing"), eq(S.autoPhotos, true)),
    );
  let created = 0;
  // Un restaurant en panne ne retient pas les autres, et la supervision d'ALTAIR le sait (C04-408).
  const suite = chacun("préparation Instagram et Facebook");
  for (const { s: st } of list)
    await suite.essayer(`établissement ${st.establishmentId}`, async () => {
      if ((await automationState(st.organizationId, dbx)).paused) return;
      const r = await prepareFor(st, now, dbx);
      created += r.created;
      if (r.toApprove) {
        const to = await marketingManagers(st.organizationId, st.establishmentId, dbx);
        const href = `/${st.autoNetworks.includes("instagram") ? "instagram" : "facebook"}?e=${st.establishmentId}`;
        // Le nouveau message compte tout ce qui attend et remplace celui de la veille, encore non lu (C16-206).
        await dbx.transaction(async (tx) => {
          const n = await tx.$count(
            P,
            and(
              eq(P.organizationId, st.organizationId),
              eq(P.establishmentId, st.establishmentId),
              stillToApprove(now),
            ),
          );
          if (!n) return;
          await settleNotifications(tx, st.organizationId, { kinds: ["social_a_valider"], href, userIds: to });
          await notify(tx, st.organizationId, to, {
            kind: "social_a_valider",
            establishmentId: st.establishmentId,
            title: `${n} publication${n > 1 ? "s" : ""} Instagram / Facebook à valider`,
            body: `${n > 1 ? "Préparées" : "Préparée"} automatiquement par ALTAIR : relisez puis validez ou écartez.`,
            href,
          });
        });
      }
    });
  suite.conclure();
  return created;
}

async function prepareFor(st: Settings, now: Date, dbx: DB): Promise<{ created: number; toApprove: number }> {
  const out = { created: 0, toApprove: 0 };
  const today = parisDay(now);
  const slots = slotsFor(rhythm(valuesOf(st)), today, 4).filter(
    (d) => d > now && d.getTime() - now.getTime() <= LEAD_HOURS * 3_600_000,
  );
  if (!slots.length) return out;
  const here = and(eq(P.organizationId, st.organizationId), eq(P.establishmentId, st.establishmentId));
  // Écartées par un changement de réglages (origine vidée) : ni leur jour ni leur source ne sont pris.
  const live = sql`NOT (${P.status} = 'annule' AND ${P.sourceKey} IS NULL)`;
  const near = await dbx
    .select({ at: P.scheduledAt, source: P.source, status: P.status, visible: encoreVisible })
    .from(P)
    .where(
      and(
        here,
        live,
        gte(P.scheduledAt, parisInstant(today, "00:00")),
        lt(P.scheduledAt, parisInstant(addDaysIso(today, 5), "00:00")),
      ),
    );
  const free = slots.filter((slot) => {
    const day = near.filter((p) => parisDay(p.at) === parisDay(slot));
    return (
      !day.some((p) => (AUTO_SOURCES as readonly string[]).includes(p.source)) &&
      // En échec ou retirée partout : elle ne compte pas dans les publications du jour (C04-388).
      day.filter((p) => p.status !== "annule" && p.status !== "echec" && p.visible).length < st.maxPostsPerDay
    );
  });
  if (!free.length) return out;
  const ctx = await preparerCtx(st, dbx);
  const alone = !st.requireApproval && !!ctx && !!(await activeConnection(st.organizationId, st.establishmentId, dbx));
  const [info, policy] = [
    await estInfo(st.organizationId, st.establishmentId, now, dbx),
    await reputationPolicyFor({ organizationId: st.organizationId }, [st.establishmentId], dbx),
  ];
  const words = policy.get(st.establishmentId)?.forbiddenWords ?? [];
  const used = new Set(
    (
      await dbx
        .select({ s: P.source, k: P.sourceKey })
        .from(P)
        .where(and(here, isNotNull(P.sourceKey)))
    ).map((r) => `${factSourceOf(r.s)}|${r.k}`),
  );
  const drinks = free.length ? await menuDrinks(st.organizationId, dbx) : [];
  // Publié ou programmé par l'équipe elle-même : la même fête ou le même avis ne repart pas tout seul (C04-365).
  const byHand = await socialByHand(st.organizationId, st.establishmentId, now, dbx);
  const told = byHand.map((p) => p.text);
  for (const slot of free) {
    const day = parisDay(slot);
    const first = await nextPhoto(st, dbx);
    if (!first) break; // sans photo, rien ne se publie sur Instagram : la page le dit
    const rests = (at: Date | string | null) => !at || addDaysIso(parisDay(new Date(at)), st.repeatDays) <= day;
    // Le plat vient d'être publié à la main avec une autre photo : la photo suivante, s'il y en a une de reposée.
    const lately = byHand
      .filter((p) => addDaysIso(p.day, st.repeatDays) > day && addDaysIso(day, st.repeatDays) > p.day)
      .map((p) => p.text);
    const again = (title: string | null) => tellsPhoto(lately, photoSubject(title));
    const other = again(first.title) ? await nextPhoto(st, dbx, again) : null;
    const next = other && rests(other.lastTurn) ? other : first;
    const facts = await gatherCommonFacts(
      ctx,
      {
        organizationId: st.organizationId,
        establishmentId: st.establishmentId,
        srcMenu: false,
        srcEvents: false,
        srcHours: st.srcClosures,
        srcBestSellers: st.srcBestSellers,
        srcSeasonal: st.srcSeasonal,
        srcReviews: st.srcReviews,
        reviewMinRating: st.reviewMinRating,
      },
      day,
      now,
      dbx,
      used,
    );
    // Une photo n'est le sujet que si elle n'est pas parue, ni n'a été écartée, depuis `repeatDays` jours ; sinon elle illustre un autre sujet.
    const rested = rests(next.lastTurn);
    if (st.srcPhotos && rested && !(await noVisitOn(st.organizationId, st.establishmentId, day, dbx)))
      facts.push({ source: "photo", key: `${next.id}:${day}`, title: photoSubject(next.title), mediaId: next.id });
    const recent = await dbx
      .select({ source: P.source })
      .from(P)
      .where(and(here, ne(P.status, "annule"), inArray(P.source, [...AUTO_SOURCES])))
      .orderBy(desc(P.scheduledAt))
      .limit(5);
    const f = pickSource(
      facts.filter((x) => !used.has(`${x.source}|${x.key}`) && !toldByHand(told, x)),
      recent.map((r) => factSourceOf(r.source)),
    );
    if (!f) continue; // aucune donnée réelle pour ce créneau : rien n'est inventé
    const turn = preparedTurn(f.source, used);
    used.add(`${f.source}|${f.key}`);
    // Un verre de vin n'illustre pas une fermeture : la photo suivante, s'il y en a une.
    const photo =
      f.source !== "photo" && mentionsAlcohol(next.title, drinks)
        ? ((await nextPhoto(st, dbx, (title) => mentionsAlcohol(title, drinks))) ?? next)
        : next;
    const caption = withHashtags(
      templateDraft(f, { ...info, publishDay: day }, turn).summary,
      parseHashtags(st.hashtags),
    );
    const bad = findForbiddenWords(caption, words);
    const alcohol = mentionsAlcohol(caption, drinks) || mentionsAlcohol(photo.title, drinks);
    const source = sourceOf(f.source);
    // Un avis client repris sur les réseaux est toujours relu par une personne (audit Marketing MK-06).
    const status: SocialStatus =
      alone && source !== "avis" && !bad.length && !alcohol && !captionProblems(caption, st.autoNetworks).length
        ? "planifie"
        : "a_valider";
    const done = await dbx.transaction(async (tx) => {
      const [p] = await tx
        .insert(P)
        .values({
          organizationId: st.organizationId,
          establishmentId: st.establishmentId,
          source,
          sourceKey: f.key,
          networks: st.autoNetworks,
          caption,
          scheduledAt: slot,
          status,
          publicToken: randomBytes(24).toString("base64url"),
          mediaIds: [photo.id],
          lastError: bad.length
            ? `Mot interdit dans le texte : « ${bad.join(" », « ")} ». Corrigez-le, puis validez.`
            : alcohol
              ? ALCOHOL_HOLD
              : null,
          ...(status === "planifie" ? { approvedAt: now } : {}),
        })
        .onConflictDoNothing()
        .returning({ id: P.id });
      if (!p) return false;
      await writeAudit(tx, {
        organizationId: st.organizationId,
        userId: null,
        action: "social.post_auto",
        entityType: "social_post",
        entityId: p.id,
        after: { source, sourceKey: f.key, scheduledAt: slot.toISOString(), status },
      });
      return true;
    });
    if (!done) continue;
    out.created++;
    if (status === "a_valider") out.toApprove++;
  }
  return out;
}
