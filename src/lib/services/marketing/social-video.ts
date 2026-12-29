/**
 * Vidéos des reels Instagram et des vidéos Facebook (v0.637, audit Marketing lot 4).
 * Envoi par morceaux de 4 Mo (les envois du site sont limités à 6 Mo), vérification à la fin (MP4 / MOV, 3 s à 15 min,
 * index « moov » remis devant si besoin), lecture publique par Meta au moment de la publication, effacement des données
 * deux jours après la publication (ou un jour après un envoi abandonné). 100 Mo au plus par vidéo.
 * Droits : `marketing.manage` ; établissement vérifié ; chaque étape auditée sauf les morceaux.
 */
import { randomBytes } from "node:crypto";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { estInfecte } from "@/lib/services/core/fichiers-recus";
import { REFUS_VIRUS } from "@/lib/files/antivirus";
import { fastStart, inspectMp4, reelAdvice } from "@/lib/social/mp4";
import { DomainError } from "@/lib/errors";

export class VideoError extends DomainError {}

const V = schema.socialVideos,
  VP = schema.socialVideoParts;

export const VIDEO_PART_BYTES = 4 * 1024 * 1024;
export const VIDEO_MAX_BYTES = 100 * 1024 * 1024;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

async function ownVideo(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new VideoError("Vidéo introuvable.");
  const [v] = await dbx
    .select()
    .from(V)
    .where(and(eq(V.id, id), eq(V.organizationId, ctx.organizationId)));
  if (!v) throw new VideoError("Vidéo introuvable.");
  await requireEstablishment(ctx, v.establishmentId, dbx);
  return v;
}

/** Début d'envoi : renvoie l'identifiant et le nombre de morceaux attendus. */
export async function startVideoUpload(
  ctx: AccessContext,
  establishmentId: string,
  input: { fileName: string; mime: string; size: number },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.manage");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const mime = input.mime === "video/quicktime" ? "video/quicktime" : input.mime === "video/mp4" ? "video/mp4" : null;
  if (!mime) throw new VideoError("Vidéo MP4 ou MOV seulement (format des téléphones).");
  if (!Number.isInteger(input.size) || input.size < 1) throw new VideoError("Fichier vide.");
  if (input.size > VIDEO_MAX_BYTES) throw new VideoError("Vidéo trop lourde : 100 Mo au plus (raccourcissez-la).");
  const parts = Math.ceil(input.size / VIDEO_PART_BYTES);
  const [v] = await dbx
    .insert(V)
    .values({
      organizationId: ctx.organizationId,
      establishmentId: e.id,
      fileName: (input.fileName || "video").slice(0, 120),
      mime,
      size: input.size,
      parts,
      publicToken: randomBytes(24).toString("base64url"),
      createdBy: ctx.userId,
    })
    .returning({ id: V.id });
  return { id: v!.id, parts, partBytes: VIDEO_PART_BYTES };
}

/** Un morceau (n° 0 à parts-1). Renvoyer un morceau le remplace. */
export async function putVideoPart(ctx: AccessContext, id: string, idx: number, data: Uint8Array, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  const v = await ownVideo(ctx, id, dbx);
  if (v.status === "efface") throw new VideoError("Envoi trop ancien : choisissez de nouveau la vidéo.");
  if (v.status !== "envoi") throw new VideoError("Cette vidéo est déjà envoyée.");
  if (!Number.isInteger(idx) || idx < 0 || idx >= v.parts) throw new VideoError("Morceau inattendu.");
  const expected = idx < v.parts - 1 ? VIDEO_PART_BYTES : v.size - VIDEO_PART_BYTES * (v.parts - 1);
  if (data.byteLength !== expected) throw new VideoError("Morceau incomplet : renvoyez la vidéo.");
  await dbx
    .insert(VP)
    .values({ videoId: v.id, organizationId: v.organizationId, idx, data: Buffer.from(data) })
    .onConflictDoUpdate({ target: [VP.videoId, VP.idx], set: { data: Buffer.from(data) } });
}

/** Fin d'envoi : vérifie la vidéo, met l'index devant si besoin, la marque prête. */
export async function finishVideoUpload(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  const v = await ownVideo(ctx, id, dbx);
  if (v.status !== "envoi" && v.status !== "pret") throw new VideoError("Vidéo effacée : envoyez-la de nouveau.");
  const rows = await dbx
    .select({ idx: VP.idx, data: VP.data })
    .from(VP)
    .where(eq(VP.videoId, v.id))
    .orderBy(asc(VP.idx));
  if (rows.length !== v.parts || rows.some((r, i) => r.idx !== i))
    throw new VideoError("Envoi incomplet : renvoyez la vidéo.");
  const whole = Buffer.concat(rows.map((r) => r.data));
  // Fin rappelée après une coupure : rien n'est refait, mais le conseil pour Instagram est redonné.
  if (v.status === "pret") return { id: v.id, seconds: v.seconds, advice: reelAdvice(whole) };
  if (whole.byteLength !== v.size) throw new VideoError("Envoi incomplet : renvoyez la vidéo.");
  if (await estInfecte(whole, ctx.userId)) {
    await dbx.delete(VP).where(eq(VP.videoId, v.id));
    throw new VideoError(REFUS_VIRUS);
  }
  const info = inspectMp4(whole);
  if (!info.ok) throw new VideoError(info.problem ?? "Vidéo illisible.");
  let file: Uint8Array = whole;
  if (!info.moovFirst) {
    const fixed = fastStart(whole);
    if (!fixed) throw new VideoError("Vidéo à préparer autrement : exportez-la en MP4 depuis votre téléphone.");
    file = fixed;
  }
  const seconds = Math.round(info.seconds ?? 0);
  await dbx.transaction(async (tx) => {
    // Fin d'envoi rappelée pendant la première (réponse lente, nouvel essai) : la vidéo est déjà prête, rien n'est refait.
    const [held] = await tx.select({ status: V.status }).from(V).where(eq(V.id, v.id)).for("update");
    if (held?.status === "pret") return;
    if (held?.status !== "envoi") throw new VideoError("Vidéo effacée : envoyez-la de nouveau.");
    if (file !== whole) {
      await tx.delete(VP).where(eq(VP.videoId, v.id));
      for (let i = 0; i < v.parts; i++)
        await tx.insert(VP).values({
          videoId: v.id,
          organizationId: v.organizationId,
          idx: i,
          data: Buffer.from(file.subarray(i * VIDEO_PART_BYTES, Math.min(file.byteLength, (i + 1) * VIDEO_PART_BYTES))),
        });
    }
    await tx.update(V).set({ status: "pret", seconds, readyAt: new Date() }).where(eq(V.id, v.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "social.video_upload",
      entityType: "social_video",
      entityId: v.id,
      after: { size: v.size, seconds, fastStart: file !== whole },
    });
  });
  return { id: v.id, seconds, advice: reelAdvice(file) };
}

/**
 * Lecture publique par Meta et par l'aperçu (adresse non devinable), seulement pour une vidéo prête liée à une publication
 * planifiée ou publiée. `range` : octets demandés [start, end] (en-tête Range), sinon tout le fichier ; `stream` vaut null
 * quand le début demandé dépasse la fin. Lue morceau par morceau (tour 87) : un fichier de 100 Mo chargé en entier prenait
 * environ 300 Mo de mémoire par lecture, et l'aperçu attendait la fin du chargement pour démarrer.
 */
export async function readPublicVideo(
  token: string,
  range: { start: number; end: number | null } | null,
  dbx: DB = defaultDb,
): Promise<{
  mime: string;
  total: number;
  start: number;
  end: number;
  stream: ReadableStream<Uint8Array<ArrayBuffer>> | null;
} | null> {
  if (!/^[A-Za-z0-9_-]{32}$/.test(token)) return null;
  const [v] = await dbx
    .select({ id: V.id, mime: V.mime, size: V.size })
    .from(V)
    .where(
      and(
        eq(V.publicToken, token),
        eq(V.status, "pret"),
        sql`EXISTS (SELECT 1 FROM social_posts sp WHERE sp.video_id = ${V.id} AND sp.status IN ('planifie', 'publie', 'partiel'))`,
      ),
    );
  if (!v) return null;
  const start = range?.start ?? 0;
  const end = Math.min(v.size - 1, range?.end ?? v.size - 1);
  const infos = { mime: v.mime, total: v.size, start, end };
  if (start > end) return { ...infos, stream: null };
  let at = start;
  const stream = new ReadableStream<Uint8Array<ArrayBuffer>>(
    {
      async pull(controller) {
        const idx = Math.floor(at / VIDEO_PART_BYTES);
        const [part] = await dbx
          .select({ data: VP.data })
          .from(VP)
          .where(and(eq(VP.videoId, v.id), eq(VP.idx, idx)));
        const from = at - idx * VIDEO_PART_BYTES;
        const bytes = part?.data.subarray(from, end + 1 - idx * VIDEO_PART_BYTES);
        // Effacée pendant la lecture : la lecture s'arrête en erreur, jamais sur un fichier tronqué pris pour entier.
        if (!bytes?.length) throw new Error("Vidéo effacée pendant sa lecture.");
        controller.enqueue(new Uint8Array(bytes));
        at += bytes.length;
        if (at > end) controller.close();
      },
    },
    { highWaterMark: 1 },
  );
  return { ...infos, stream };
}

/** Vidéo prête de l'établissement (pour programmer un reel), ou erreur lisible. */
export async function readyVideo(ctx: AccessContext, id: string, establishmentId: string, dbx: DB = defaultDb) {
  const v = await ownVideo(ctx, id, dbx);
  if (v.establishmentId !== establishmentId) throw new VideoError("Vidéo d'un autre établissement.");
  if (v.status !== "pret") throw new VideoError("Vidéo pas encore envoyée en entier.");
  return v;
}

/**
 * Effacement (planificateur) : données d'une vidéo dont toutes les publications sont finies depuis 2 jours, ou jamais
 * programmée 2 jours après l'envoi ; envoi abandonné depuis 1 jour. La ligne reste (taille, durée) sans les données.
 */
export async function purgeSocialVideos(now = new Date(), dbx: DB = defaultDb): Promise<number> {
  const twoDays = new Date(now.getTime() - 2 * 86_400_000),
    oneDay = new Date(now.getTime() - 86_400_000);
  const aEffacer = and(
    isNull(V.purgedAt),
    sql`(
          (${V.status} = 'envoi' AND ${V.createdAt} < ${oneDay})
          OR (${V.status} = 'pret' AND ${V.createdAt} < ${twoDays} AND NOT EXISTS (
            SELECT 1 FROM social_posts sp WHERE sp.video_id = ${V.id}
              AND (sp.status IN ('a_valider', 'planifie') OR sp.updated_at >= ${twoDays})
          ))
        )`,
  );
  const vues = (await dbx.select({ id: V.id }).from(V).where(aEffacer).limit(50)).map((r) => r.id);
  if (!vues.length) return 0;
  return dbx.transaction(async (tx) => {
    // Tenues puis relues (C12-379) : une vidéo programmée à cet instant était effacée, et la publication partait sans elle.
    await tx.select({ id: V.id }).from(V).where(inArray(V.id, vues)).orderBy(V.id).for("update");
    const rows = await tx
      .select({ id: V.id })
      .from(V)
      .where(and(inArray(V.id, vues), aEffacer));
    if (!rows.length) return 0;
    const ids = rows.map((r) => r.id);
    await tx.delete(VP).where(inArray(VP.videoId, ids));
    await tx.update(V).set({ status: "efface", purgedAt: now }).where(inArray(V.id, ids));
    return ids.length;
  });
}

/** Vidéo encore là, tenue jusqu'à la fin du geste : le ménage ne l'efface plus pendant ce temps (C12-379). */
export async function tenirVideo(tx: Pick<DB, "select">, organizationId: string, id: string): Promise<boolean> {
  const [v] = await tx
    .select({ id: V.id })
    .from(V)
    .where(and(eq(V.id, id), eq(V.organizationId, organizationId), eq(V.status, "pret")))
    .for("key share");
  return !!v;
}
