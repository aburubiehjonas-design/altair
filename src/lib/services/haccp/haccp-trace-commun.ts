import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { type DB, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { sniffMime } from "@/lib/services/team/employee-commun";
import { requireEstablishment } from "@/lib/services/core/scope";

export const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
export const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
/**
 * Photo d'étiquette : 1,5 Mo au plus (test de charge 20 restaurants, 18/12/2026). L'application la réduit à 1 200 px
 * (130 à 450 Ko) ; le serveur acceptait 5 Mo, si bien qu'une photo non réduite (vieux navigateur) pesait 10 fois plus
 * pendant les 6 mois de conservation. Les autres photos (nettoyage, réception, affichages) gardent 5 Mo.
 */
export const MAX_PHOTO_BYTES = 1.5 * 1024 * 1024;

export async function scopeAll(ctx: AccessContext, ids: string[], dbx: DB) {
  for (const id of ids) await requireEstablishment(ctx, id, dbx);
}

/** Photos par étiquette (v0.249) : autant que voulu dans la limite du raisonnable, ajoutées à tout moment. */
export const MAX_TRACE_PHOTOS = 30;

/** Vérifie chaque photo (5 Mo, JPEG/PNG/WebP) et renvoie son type. */
export function checkPhotos(photos: Uint8Array[]) {
  return photos.map((p) => {
    if (p.length > MAX_PHOTO_BYTES)
      throw new HaccpError(
        "Photo trop lourde (1,5 Mo au maximum) : reprenez-la depuis l'application ALTAIR, qui la réduit toute seule.",
      );
    const mime = sniffMime(p);
    if (!mime || !mime.startsWith("image/")) throw new HaccpError("La photo doit être une image JPEG, PNG ou WebP.");
    return { data: p, mime };
  });
}
export const asList = (photos: Uint8Array[] | Uint8Array | null) =>
  (photos instanceof Uint8Array ? [photos] : (photos ?? [])).filter((p) => p.length > 0);

export async function insertPhotos(
  tx: DB,
  ctx: AccessContext,
  traceLabelId: string,
  establishmentId: string,
  photos: { data: Uint8Array; mime: string }[],
) {
  if (!photos.length) return [];
  return tx
    .insert(schema.traceLabelPhotos)
    .values(
      photos.map((p) => ({
        organizationId: ctx.organizationId,
        establishmentId,
        traceLabelId,
        data: Buffer.from(p.data),
        mime: p.mime,
        size: p.data.length,
        addedBy: ctx.userId,
      })),
    )
    .returning({ id: schema.traceLabelPhotos.id });
}

/** Étiquette de l'organisation, avec contrôle de l'établissement. */
export async function loadTrace(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new HaccpError("Étiquette introuvable.", { code: "introuvable" });
  const [t] = await dbx
    .select({
      id: schema.traceLabels.id,
      establishmentId: schema.traceLabels.establishmentId,
      cancelledAt: schema.traceLabels.cancelledAt,
    })
    .from(schema.traceLabels)
    .where(and(eq(schema.traceLabels.id, id), eq(schema.traceLabels.organizationId, ctx.organizationId)));
  if (!t) throw new HaccpError("Étiquette introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, t.establishmentId, dbx);
  return t;
}

/**
 * Tour 142 : un collègue complète ou annule l'étiquette pendant qu'on touche à ses photos. Relue sous verrou : sinon la photo
 * partait sur l'ancienne étiquette, annulée, et l'écran répondait « enregistré ».
 */
export async function lockLiveTrace(tx: Pick<DB, "select">, id: string) {
  const T = schema.traceLabels;
  const [cur] = await tx.select({ cancelledAt: T.cancelledAt }).from(T).where(eq(T.id, id)).for("update");
  if (!cur || cur.cancelledAt)
    throw new HaccpError(
      "Un collègue vient de compléter ou d'annuler cette étiquette : rouvrez la page pour voir la bonne.",
    );
}
