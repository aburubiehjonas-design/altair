/**
 * Publication automatique des réponses aux avis Google (v0.132, ADR-141).
 *
 * - Par établissement et par note (1 à 5 ★), désactivée par défaut ; activer un niveau exige `reviews.manage`, Google connecté
 *   avec un établissement Google choisi, une organisation réelle et le texte « PUBLIER AUTOMATIQUEMENT ».
 * - Seuls les avis NOUVEAUX (créés chez Google après l'activation et après la connexion) sont concernés : jamais l'historique.
 * - Réponse = moteur de modèles v0.90 (action, modèle, ton, langue, signature). Un mot interdit (ou plus de 4096 octets) :
 *   jamais publié, brouillon bloqué et alerte. Mots interdits revérifiés juste avant la publication avec les réglages du moment.
 * - Délai par note avant publication (une personne peut modifier, annuler ou publier au prochain passage).
 * - Jamais deux publications (une ligne par avis, réservation atomique), jamais d'écrasement : relecture de l'avis chez Google
 *   juste avant `updateReply` (qui remplace une réponse existante).
 * - Arrêt d'urgence des automatisations, organisation de démonstration : rien n'est publié. 5 essais au plus.
 * - Audit de chaque essai de publication (au nom de la personne qui a activé la publication automatique).
 */
import { eq, and, inArray, isNull, sql } from "drizzle-orm";
import { type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { REPLY_MAX_BYTES } from "@/lib/google/business";
import { type LevelKey } from "@/lib/reputation/rules";
import { type AutopublishLevels } from "@/lib/db/schema";
import { AUTOPUBLISH_CONFIRMATION } from "@/lib/google/publishing";
import { writeAudit } from "@/lib/services/core/audit";
import { automationState } from "@/lib/services/steering/automation-state";
import { reputationPolicyFor } from "@/lib/services/marketing/reputation-policy";
import { requireEstablishment } from "@/lib/services/core/scope";
import {
  orgConnection,
  establishmentConnection,
  isConnected,
  locationOf,
} from "@/lib/services/marketing/google-connection";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import {
  settingsRow,
  draftFacts,
  LEVEL_KEYS,
  draftFor,
  levelsOf,
  orgIsDemo,
  levelsSchema,
  AutopublishError,
  A,
  P,
} from "@/lib/services/marketing/avis-auto-commun";

/** Réglages et état (Google connecté, établissement choisi, arrêt d'urgence, démonstration), avec un aperçu par note. */
export async function getAutopublish(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const row = await settingsRow(ctx.organizationId, establishmentId, dbx);
  const org = await orgConnection(ctx.organizationId, dbx);
  const est = await establishmentConnection(ctx.organizationId, establishmentId, dbx);
  const policy = (await reputationPolicyFor(ctx, [establishmentId], dbx)).get(establishmentId)!;
  const facts = await draftFacts(establishmentId, dbx);
  const previews = {} as Record<LevelKey, { text: string; blocked: string[]; hold: string[]; tooLong: boolean }>;
  for (const k of LEVEL_KEYS) {
    const d = await draftFor(
      ctx.organizationId,
      establishmentId,
      { rating: Number(k), author: null, text: null },
      dbx,
      policy,
      facts,
    );
    previews[k] = { text: d.text, blocked: d.blocked, hold: d.hold, tooLong: d.tooLong };
  }
  return {
    levels: levelsOf(row),
    enabledAt: row?.enabledAt ?? null,
    enabledBy: row?.enabledBy ?? null,
    pausedReason: row?.pausedReason ?? null,
    googleConnected: isConnected(org),
    location: locationOf(est),
    locationTitle: ((est?.publicConfig ?? {}) as { title?: string }).title ?? null,
    emergencyStop: (await automationState(ctx.organizationId, dbx)).paused,
    isDemo: await orgIsDemo(ctx.organizationId, dbx),
    previews,
  };
}

/** Enregistre les réglages. Activer un niveau : texte de confirmation, Google connecté et établissement Google choisi, aucun mot interdit. */
export async function saveAutopublish(
  ctx: AccessContext,
  establishmentId: string,
  input: {
    levels: unknown;
    confirmation?: string | null;
    /** Notes dont la case a été touchée : les autres gardent le réglage du moment, changé peut-être par une autre personne. */
    touched?: readonly LevelKey[];
  },
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const parsed = levelsSchema.safeParse(input.levels);
  if (!parsed.success) throw new AutopublishError(parsed.error.issues[0]?.message ?? "Réglages invalides.");
  const asked = parsed.data as AutopublishLevels;
  return dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `reponses-auto:${establishmentId}`);
    const before = await settingsRow(ctx.organizationId, establishmentId, tx);
    const old = levelsOf(before);
    const touched = input.touched;
    // En pause : seules les notes cochées reprennent, jamais celles d'avant la pause sans un geste. Aucune : la pause reste.
    if (touched && !touched.length && before?.pausedReason) return { enabled: [], newlyEnabled: [], cancelled: 0 };
    const levels = touched
      ? (Object.fromEntries(
          LEVEL_KEYS.map((k) => [
            k,
            touched.includes(k)
              ? asked[k]
              : { enabled: old[k].enabled && !before?.pausedReason, delayMinutes: asked[k].delayMinutes },
          ]),
        ) as AutopublishLevels)
      : asked;
    const enabled = LEVEL_KEYS.filter((k) => levels[k].enabled);
    const newly = enabled.filter((k) => !old[k].enabled || !!before?.pausedReason);
    if (newly.length) {
      if ((input.confirmation ?? "").trim().toUpperCase() !== AUTOPUBLISH_CONFIRMATION)
        throw new AutopublishError(
          `Pour activer la publication automatique, tapez exactement « ${AUTOPUBLISH_CONFIRMATION} ».`,
        );
      if (await orgIsDemo(ctx.organizationId, tx))
        throw new AutopublishError("Organisation de démonstration : aucune publication sur Google.");
      if (!isConnected(await orgConnection(ctx.organizationId, tx)))
        throw new AutopublishError("Reliez d'abord le compte Google (Réglages › Connexions).");
      if (!locationOf(await establishmentConnection(ctx.organizationId, establishmentId, tx)))
        throw new AutopublishError("Choisissez d'abord l'établissement Google correspondant (Réglages › Connexions).");
    }
    const policy = (await reputationPolicyFor(ctx, [establishmentId], tx)).get(establishmentId)!;
    const facts = await draftFacts(establishmentId, tx);
    for (const k of enabled) {
      const d = await draftFor(
        ctx.organizationId,
        establishmentId,
        { rating: Number(k), author: null, text: null },
        tx,
        policy,
        facts,
      );
      if (d.blocked.length)
        throw new AutopublishError(
          `La réponse ${k} ★ contient un mot interdit (« ${d.blocked[0]} ») : corrigez le modèle avant d'activer ce niveau.`,
        );
      if (d.hold.length)
        throw new AutopublishError(`La réponse ${k} ★ ne peut pas partir seule : ${d.hold[0]}. Corrigez le modèle.`);
      if (d.tooLong)
        throw new AutopublishError(`La réponse ${k} ★ dépasse ${REPLY_MAX_BYTES} octets : raccourcissez le modèle.`);
    }
    const values = {
      levels,
      updatedBy: ctx.userId,
      updatedAt: now,
      ...(newly.length
        ? { enabledBy: ctx.userId, enabledAt: now, confirmation: AUTOPUBLISH_CONFIRMATION, pausedReason: null }
        : {}),
    };
    await tx
      .insert(A)
      .values({ establishmentId, organizationId: ctx.organizationId, ...values })
      .onConflictDoUpdate({
        target: A.establishmentId,
        set: values,
        setWhere: eq(A.organizationId, ctx.organizationId),
      });
    // Niveau désactivé : les publications encore prévues pour cette note sont annulées.
    const off = LEVEL_KEYS.filter((k) => !levels[k].enabled).map(Number);
    let cancelled = 0;
    if (off.length) {
      const c = await tx
        .update(P)
        .set({
          status: "cancelled",
          lastError: "Publication automatique désactivée pour cette note.",
          nextAttemptAt: null,
          updatedAt: now,
        })
        .where(
          and(
            eq(P.organizationId, ctx.organizationId),
            eq(P.establishmentId, establishmentId),
            inArray(P.status, ["scheduled", "failed"]),
            isNull(P.requestedBy),
            sql`${P.reviewId} IN (SELECT id FROM reviews WHERE rating IN (${sql.join(
              off.map((n) => sql`${n}`),
              sql`, `,
            )}))`,
          ),
        )
        .returning({ id: P.id });
      cancelled = c.length;
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.autopublish_settings",
      entityType: "establishment",
      entityId: establishmentId,
      before: { levels: old, pausedReason: before?.pausedReason ?? null },
      after: { levels, confirmed: newly.length > 0, cancelled },
    });
    return { enabled: enabled.map(Number), newlyEnabled: newly.map(Number), cancelled };
  });
}
