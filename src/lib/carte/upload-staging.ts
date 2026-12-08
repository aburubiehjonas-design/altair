/**
 * Ma carte (v0.278) : dépôt d'une carte lourde en plusieurs morceaux.
 * Une action serveur accepte 5 Mo au plus et le proxy du site 6 Mo : au-delà, le fichier était refusé avant même
 * d'être lu (« Une erreur est survenue »). Le navigateur envoie donc la carte en morceaux de 3 Mo, rangés ici dans
 * le dossier temporaire du serveur au nom de l'utilisateur et de l'organisation, puis réassemblés une seule fois.
 * Un dépôt abandonné est effacé au bout d'une heure. Serveur seulement.
 */
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CARD_CHUNK_BYTES, MAX_CARD_BYTES, cardChunkCount, frMegabytes } from "./rules";

export class CardUploadError extends Error {}

type Owner = { organizationId: string; userId: string };
type Meta = Owner & { size: number; chunks: number; fileName: string; createdAt: number };

const TTL_MS = 60 * 60 * 1000;
const ID_RE = /^[0-9a-f-]{36}$/;
const root = () => join(process.env.ALTAIR_CARD_STAGING_DIR || tmpdir(), "altair-carte");
const dirOf = (id: string) => join(root(), id);

async function sweep(now = Date.now()) {
  let names: string[] = [];
  try { names = await readdir(root()); } catch { return; }
  await Promise.all(names.map(async (n) => {
    try { if (now - (await stat(join(root(), n))).mtimeMs > TTL_MS) await rm(join(root(), n), { recursive: true, force: true }); } catch { /* déjà effacé */ }
  }));
}

async function metaOf(owner: Owner, id: string): Promise<Meta> {
  if (!ID_RE.test(id)) throw new CardUploadError("Envoi inconnu : redéposez la carte.");
  let meta: Meta;
  try { meta = JSON.parse(await readFile(join(dirOf(id), "meta.json"), "utf8")) as Meta; } catch { throw new CardUploadError("Envoi expiré ou interrompu : redéposez la carte."); }
  if (meta.organizationId !== owner.organizationId || meta.userId !== owner.userId) throw new CardUploadError("Envoi inconnu : redéposez la carte.");
  return meta;
}

/** Ouvre un dépôt : vérifie la taille annoncée et renvoie son identifiant et le nombre de morceaux attendus. */
export async function startCardUpload(owner: Owner, input: { size: number; fileName: string }): Promise<{ uploadId: string; chunks: number; chunkBytes: number }> {
  const size = Math.floor(Number(input.size));
  if (!Number.isFinite(size) || size <= 0) throw new CardUploadError("Choisissez le PDF de votre carte.");
  if (size > MAX_CARD_BYTES) throw new CardUploadError(`Le PDF fait ${frMegabytes(size)} : ${frMegabytes(MAX_CARD_BYTES)} au plus. Enregistrez-le en « taille réduite » ou « qualité impression standard ».`);
  await sweep();
  const uploadId = randomUUID();
  const chunks = cardChunkCount(size);
  await mkdir(dirOf(uploadId), { recursive: true });
  const meta: Meta = { ...owner, size, chunks, fileName: String(input.fileName || "carte.pdf").slice(0, 160), createdAt: Date.now() };
  await writeFile(join(dirOf(uploadId), "meta.json"), JSON.stringify(meta));
  return { uploadId, chunks, chunkBytes: CARD_CHUNK_BYTES };
}

/** Range un morceau (numéroté à partir de 0). Chaque morceau a la taille attendue, le dernier le reste. */
export async function putCardChunk(owner: Owner, uploadId: string, index: number, bytes: Uint8Array): Promise<void> {
  const meta = await metaOf(owner, uploadId);
  if (!Number.isInteger(index) || index < 0 || index >= meta.chunks) throw new CardUploadError("Morceau inattendu : redéposez la carte.");
  const expected = index === meta.chunks - 1 ? meta.size - CARD_CHUNK_BYTES * (meta.chunks - 1) : CARD_CHUNK_BYTES;
  if (bytes.length !== expected) throw new CardUploadError("Envoi incomplet : vérifiez votre connexion et redéposez la carte.");
  await writeFile(join(dirOf(uploadId), `${index}.part`), bytes);
}

/** Réassemble la carte (tous les morceaux doivent être arrivés) puis efface le dépôt. */
export async function takeCardUpload(owner: Owner, uploadId: string): Promise<{ bytes: Uint8Array; fileName: string }> {
  const meta = await metaOf(owner, uploadId);
  const parts: Buffer[] = [];
  try {
    for (let i = 0; i < meta.chunks; i++) {
      try { parts.push(await readFile(join(dirOf(uploadId), `${i}.part`))); } catch { throw new CardUploadError("Envoi incomplet : vérifiez votre connexion et redéposez la carte."); }
    }
  } finally {
    await rm(dirOf(uploadId), { recursive: true, force: true });
  }
  const bytes = Buffer.concat(parts);
  if (bytes.length !== meta.size) throw new CardUploadError("Envoi incomplet : vérifiez votre connexion et redéposez la carte.");
  return { bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length), fileName: meta.fileName };
}
