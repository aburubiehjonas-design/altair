/**
 * Photo de profil (audit 360° du 23/12/2026, C18-019) : vue par son titulaire seulement, dans Mon compte et le menu.
 * L'image reçue est toujours refaite ici (carré de 256 px, JPEG) : ni position GPS, ni fichier piégé gardé.
 */
import { eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { photoCoupee } from "@/lib/images/photo-coupee";
import { UnsafeImageError, loadImageSafe } from "@/lib/images/safe-image";
import { AccountError } from "@/lib/services/account/account";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { writeAudit } from "@/lib/services/core/audit";

export const PHOTO_SIDE = 256;
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
type Meta = { ip: string | null };

async function squareJpeg(bytes: Uint8Array): Promise<Buffer> {
  try {
    const img = await loadImageSafe(bytes);
    // Envoi interrompu : le décodeur l'accepte et rend une image vide ou grise, gardée comme si tout allait bien.
    if (photoCoupee(bytes)) throw new AccountError("Photo arrivée incomplète. Choisissez-la à nouveau.");
    const { createCanvas } = await import("@napi-rs/canvas");
    const c = createCanvas(PHOTO_SIDE, PHOTO_SIDE);
    const g = c.getContext("2d");
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, PHOTO_SIDE, PHOTO_SIDE);
    // Centre de l'image, sans la déformer.
    const side = Math.min(img.width, img.height);
    g.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, PHOTO_SIDE, PHOTO_SIDE);
    return await c.encode("jpeg", 85);
  } catch (e) {
    if (e instanceof AccountError) throw e;
    // Image refusée par le décodeur (`InvalidArg`) : une réponse normale, pas une panne à signaler.
    const refused = e instanceof UnsafeImageError || (e as { code?: string }).code === "InvalidArg";
    if (!refused) console.error("[photo de profil]", e);
    throw new AccountError("Photo illisible. Choisissez une image JPEG, PNG ou WebP.");
  }
}

export async function saveProfilePhoto(
  userId: string,
  bytes: Uint8Array,
  meta: Meta,
  dbx: DB = defaultDb,
): Promise<void> {
  assertNotAssistance((m) => new AccountError(m));
  if (!bytes.length) throw new AccountError("Choisissez une photo.");
  if (bytes.length > PHOTO_MAX_BYTES) throw new AccountError("Photo trop lourde : 5 Mo au plus.");
  const data = await squareJpeg(bytes);
  const now = new Date();
  await withoutTenant(() =>
    dbx.transaction(async (tx) => {
      await tx
        .insert(schema.userPhotos)
        .values({ userId, data, updatedAt: now })
        .onConflictDoUpdate({ target: schema.userPhotos.userId, set: { data, updatedAt: now } });
      await tx.update(schema.users).set({ photoAt: now }).where(eq(schema.users.id, userId));
      await writeAudit(tx, {
        organizationId: null,
        userId,
        action: "account.photo_saved",
        entityType: "user",
        entityId: userId,
        ip: meta.ip,
      });
    }),
  );
}

export async function removeProfilePhoto(userId: string, meta: Meta, dbx: DB = defaultDb): Promise<void> {
  assertNotAssistance((m) => new AccountError(m));
  await withoutTenant(() =>
    dbx.transaction(async (tx) => {
      const gone = await tx
        .delete(schema.userPhotos)
        .where(eq(schema.userPhotos.userId, userId))
        .returning({ userId: schema.userPhotos.userId });
      await tx.update(schema.users).set({ photoAt: null }).where(eq(schema.users.id, userId));
      if (gone.length)
        await writeAudit(tx, {
          organizationId: null,
          userId,
          action: "account.photo_removed",
          entityType: "user",
          entityId: userId,
          ip: meta.ip,
        });
    }),
  );
}

export async function readProfilePhoto(userId: string, dbx: DB = defaultDb): Promise<Buffer | null> {
  const [p] = await withoutTenant(() =>
    dbx
      .select({ data: schema.userPhotos.data })
      .from(schema.userPhotos)
      .where(eq(schema.userPhotos.userId, userId))
      .limit(1),
  );
  return p?.data ?? null;
}
