import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { isNetwork } from "@/lib/social/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { logged } from "@/lib/fallback";
import { hhmm, S } from "@/lib/services/marketing/social-commun";

export const settingsSchema = z.object({
  networks: z
    .array(z.string())
    .transform((a) => [...new Set(a)])
    .refine((a) => a.length > 0 && a.every(isNetwork), "Choisissez au moins un réseau"),
  requireApproval: z.boolean(),
  autoMenu: z.boolean(),
  menuTime: hhmm("Menu du jour"),
  autoEvents: z.boolean(),
  eventTime: hhmm("Événements"),
  closureDaysBefore: z.coerce.number().int().min(0, "Entre 0 et 14 jours").max(14, "Entre 0 et 14 jours"),
  autoReviews: z.boolean(),
  reviewMinRating: z.coerce.number().int().min(4, "Note minimale : 4 ou 5").max(5, "Note minimale : 4 ou 5"),
  reviewTime: hhmm("Avis"),
  hashtags: z
    .string()
    .trim()
    .max(500, "Hashtags : 500 caractères au plus")
    .optional()
    .nullable()
    .transform((v) => v || null),
  maxPostsPerDay: z.coerce
    .number()
    .int()
    .min(1, "Publications par jour : de 1 à 5")
    .max(5, "Publications par jour : de 1 à 5")
    .optional()
    .default(2),
  repeatDays: z.coerce
    .number()
    .int()
    .min(0, "Écart entre deux publications du même sujet : de 0 à 90 jours")
    .max(90, "Écart entre deux publications du même sujet : de 0 à 90 jours")
    .optional()
    .default(14),
  autoBestTimes: z.boolean().optional().default(false),
  autoPhotos: z.boolean().optional().default(false),
  photosPerWeek: z.coerce
    .number()
    .int()
    .min(1, "Photos par semaine : de 1 à 7")
    .max(7, "Photos par semaine : de 1 à 7")
    .optional()
    .default(3),
  photoTime: hhmm("Photos").optional().default("12:00"),
});
export type SocialSettingsInput = z.input<typeof settingsSchema>;
export const DEFAULT_SOCIAL_SETTINGS = {
  networks: ["instagram", "facebook"],
  requireApproval: true,
  autoMenu: false,
  menuTime: "11:00",
  autoEvents: false,
  eventTime: "18:00",
  closureDaysBefore: 3,
  autoReviews: false,
  reviewMinRating: 5,
  reviewTime: "17:30",
  hashtags: null as string | null,
  maxPostsPerDay: 2,
  repeatDays: 14,
  autoBestTimes: false,
  autoPhotos: false,
  photosPerWeek: 3,
  photoTime: "12:00",
};

export async function getSocialSettings(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const [r] = await dbx
    .select()
    .from(S)
    .where(and(eq(S.establishmentId, e.id), eq(S.organizationId, ctx.organizationId)));
  if (!r) return { configured: false, ...DEFAULT_SOCIAL_SETTINGS };
  return {
    configured: true,
    networks: r.networks,
    requireApproval: r.requireApproval,
    autoMenu: r.autoMenu,
    menuTime: r.menuTime,
    autoEvents: r.autoEvents,
    eventTime: r.eventTime,
    closureDaysBefore: r.closureDaysBefore,
    autoReviews: r.autoReviews,
    reviewMinRating: r.reviewMinRating,
    reviewTime: r.reviewTime,
    hashtags: r.hashtags,
    maxPostsPerDay: r.maxPostsPerDay,
    repeatDays: r.repeatDays,
    autoBestTimes: r.autoBestTimes,
    autoPhotos: r.autoPhotos,
    photosPerWeek: r.photosPerWeek,
    photoTime: r.photoTime,
  };
}

export async function saveSocialSettings(
  ctx: AccessContext,
  establishmentId: string,
  input: SocialSettingsInput,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.manage");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const v = settingsSchema.parse(input);
  const values = { ...v, updatedAt: new Date() };
  await dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `reseaux-reglages:${e.id}`);
    const before = await getSocialSettings(ctx, e.id, tx as unknown as DB);
    // Les publications automatiques partent avec les droits de `updatedBy`. Programmer une photo garde les hashtags et passait
    // par ici : la personne en devenait responsable, et son départ les arrêtait toutes (C04-361).
    const takesOver = v.autoPhotos !== before.autoPhotos || v.requireApproval !== before.requireApproval;
    await tx
      .insert(S)
      .values({ establishmentId: e.id, organizationId: ctx.organizationId, ...values, updatedBy: ctx.userId })
      .onConflictDoUpdate({
        target: S.establishmentId,
        set: { ...values, ...(takesOver ? { updatedBy: ctx.userId } : {}) },
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "social.settings_save",
      entityType: "establishment",
      entityId: e.id,
      after: v,
    });
  });
}

/**
 * Change une partie des réglages, relus sous verrou : les autres gardent la valeur enregistrée entre-temps, comme
 * « Publier seulement après accord » coché par un collègue au même instant (C07-086). `null` : rien à changer.
 */
export async function changeSocialSettings(
  ctx: AccessContext,
  establishmentId: string,
  change: (cur: Awaited<ReturnType<typeof getSocialSettings>>) => Partial<SocialSettingsInput> | null,
  dbx: DB = defaultDb,
): Promise<void> {
  assertPermission(ctx, "marketing.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  await dbx.transaction(async (t) => {
    const tx = t as unknown as DB;
    await unSeulGeste(t, `reseaux-reglages:${establishmentId}`);
    const cur = await getSocialSettings(ctx, establishmentId, tx);
    const part = change(cur);
    if (part) await saveSocialSettings(ctx, establishmentId, { ...cur, ...part }, tx);
  });
}

/**
 * Réseaux et hashtags choisis en programmant une photo ou une vidéo, gardés pour la prochaine fois (Jonas, 18/12).
 * `hashtags` null : le champ n'était pas à l'écran, rien n'est changé. La publication est déjà programmée : un échec ici
 * est journalisé et n'est jamais annoncé comme un échec de la publication (qui serait alors programmée deux fois).
 */
export async function rememberSocialChoices(
  ctx: AccessContext,
  establishmentId: string,
  networks: string[],
  hashtags: string[] | null,
  dbx: DB = defaultDb,
): Promise<void> {
  const key = (xs: readonly string[]) => [...new Set(xs)].sort().join();
  const save = changeSocialSettings(
    ctx,
    establishmentId,
    (cur) => {
      const tags = hashtags ? hashtags.join(" ") || null : cur.hashtags;
      if (!networks.length || (key(networks) === key(cur.networks) && tags === (cur.hashtags ?? null))) return null;
      return { networks, hashtags: tags };
    },
    dbx,
  );
  await save.catch(logged("réseaux sociaux, choix gardés", undefined));
}
