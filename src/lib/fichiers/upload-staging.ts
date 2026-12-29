/**
 * Mes fichiers (v0.523) : dépôt d'un fichier lourd en plusieurs morceaux (repris de l'ancien dépôt de Ma carte, v0.278).
 * Une action serveur accepte 5 Mo au plus et le proxy du site 6 Mo : le navigateur envoie donc le fichier en morceaux de
 * 3 Mo, rangés ici dans le dossier temporaire du serveur au nom de l'utilisateur et de l'organisation, puis réassemblés
 * une seule fois. Un dépôt abandonné est effacé au bout d'une heure. Serveur seulement.
 */
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { dossierPartage } from "@/lib/files/dossier-partage";
import { REFUS_VIRUS } from "@/lib/files/antivirus";
import { estInfecte } from "@/lib/services/core/fichiers-recus";
import { CHUNK_BYTES, ENVOI_EXPIRE, MAX_FILE_BYTES, chunkCount, frSize, keptFileName } from "./rules";

export class FileUploadError extends Error {}

type Owner = { organizationId: string; userId: string };
type Meta = Owner & { size: number; chunks: number; fileName: string; createdAt: number };

const TTL_MS = 60 * 60 * 1000;
const ID_RE = /^[0-9a-f-]{36}$/;
const root = () => join(dossierPartage(process.env.ALTAIR_UPLOAD_STAGING_DIR), "altair-fichiers");
const dirOf = (id: string) => join(root(), id);

/** Efface les dépôts de plus d'une heure (appelé aussi toutes les 5 minutes par le nettoyage d'ALTAÏR PDF). */
export async function sweepUploads(now = Date.now()) {
  let names: string[] = [];
  try {
    names = await readdir(root());
  } catch {
    return;
  }
  await Promise.all(
    names.map(async (n) => {
      try {
        if (now - (await stat(join(root(), n))).mtimeMs > TTL_MS)
          await rm(join(root(), n), { recursive: true, force: true });
      } catch {
        /* déjà effacé */
      }
    }),
  );
}

async function metaOf(owner: Owner, id: string): Promise<Meta> {
  if (!ID_RE.test(id)) throw new FileUploadError("Envoi inconnu : redéposez le fichier.");
  let meta: Meta;
  try {
    meta = JSON.parse(await readFile(join(dirOf(id), "meta.json"), "utf8")) as Meta;
  } catch {
    throw new FileUploadError(ENVOI_EXPIRE);
  }
  if (meta.organizationId !== owner.organizationId || meta.userId !== owner.userId)
    throw new FileUploadError("Envoi inconnu : redéposez le fichier.");
  return meta;
}

/** Fichiers en attente gardés pour une personne ; au-delà, ses plus anciens partent (C12-348). */
export const PENDING_OWNER_BYTES = 600 * 1024 * 1024;
/** Et pour tout le monde : le disque est aussi celui de la base de données. */
export const PENDING_ALL_BYTES = 6 * 1024 * 1024 * 1024;

/** Fait la place d'un nouveau dépôt, aux dépens des seuls anciens dépôts de la même personne. */
async function makeRoom(owner: Owner, size: number, most: { owner: number; all: number }): Promise<void> {
  const names = await readdir(root()).catch(() => [] as string[]);
  const metas = await Promise.all(
    names
      .filter((n) => ID_RE.test(n))
      .map((id) =>
        readFile(join(dirOf(id), "meta.json"), "utf8").then(
          (t) => ({ id, ...(JSON.parse(t) as Meta) }),
          () => null,
        ),
      ),
  );
  const waiting = metas.filter((m) => m !== null);
  const mine = waiting
    .filter((m) => m.organizationId === owner.organizationId && m.userId === owner.userId)
    .sort((a, b) => a.createdAt - b.createdAt);
  let own = mine.reduce((n, m) => n + m.size, 0);
  let all = waiting.reduce((n, m) => n + m.size, 0);
  for (const m of mine) {
    if (own + size <= most.owner && all + size <= most.all) return;
    await rm(dirOf(m.id), { recursive: true, force: true });
    own -= m.size;
    all -= m.size;
  }
  if (all + size > most.all)
    throw new FileUploadError("Beaucoup de fichiers sont en cours d'envoi : réessayez dans quelques minutes.");
}

/** Ouvre un dépôt : vérifie la taille annoncée et renvoie son identifiant et le nombre de morceaux attendus. */
export async function startUpload(
  owner: Owner,
  input: { size: number; fileName: string },
  /** Taille maximale acceptée (25 Mo par défaut ; ALTAÏR PDF accepte 100 Mo). */
  maxBytes: number = MAX_FILE_BYTES,
  /** Place laissée aux fichiers en attente, réglable pour les essais. */
  most = { owner: PENDING_OWNER_BYTES, all: PENDING_ALL_BYTES },
): Promise<{ uploadId: string; chunks: number; chunkBytes: number }> {
  const size = Math.floor(Number(input.size));
  if (!Number.isFinite(size) || size <= 0) throw new FileUploadError("Choisissez un fichier.");
  if (size > maxBytes) throw new FileUploadError(`Le fichier fait ${frSize(size)} : ${frSize(maxBytes)} au plus.`);
  await sweepUploads();
  await makeRoom(owner, size, most);
  const uploadId = randomUUID();
  const chunks = chunkCount(size);
  await mkdir(dirOf(uploadId), { recursive: true });
  const meta: Meta = {
    ...owner,
    size,
    chunks,
    fileName: keptFileName(String(input.fileName || "fichier")),
    createdAt: Date.now(),
  };
  await writeFile(join(dirOf(uploadId), "meta.json"), JSON.stringify(meta));
  return { uploadId, chunks, chunkBytes: CHUNK_BYTES };
}

/** Range un morceau (numéroté à partir de 0). Chaque morceau a la taille attendue, le dernier le reste. */
export async function putChunk(owner: Owner, uploadId: string, index: number, bytes: Uint8Array): Promise<void> {
  const meta = await metaOf(owner, uploadId);
  if (!Number.isInteger(index) || index < 0 || index >= meta.chunks)
    throw new FileUploadError("Morceau inattendu : redéposez le fichier.");
  const expected = index === meta.chunks - 1 ? meta.size - CHUNK_BYTES * (meta.chunks - 1) : CHUNK_BYTES;
  if (bytes.length !== expected)
    throw new FileUploadError("Envoi incomplet : vérifiez votre connexion et redéposez le fichier.");
  await writeFile(join(dirOf(uploadId), `${index}.part`), bytes);
}

/** Réassemble le fichier (tous les morceaux doivent être arrivés) puis efface le dépôt (sauf `keep`). */
export async function takeUpload(
  owner: Owner,
  uploadId: string,
  opts: { keep?: boolean } = {},
): Promise<{ bytes: Uint8Array; fileName: string }> {
  const meta = await metaOf(owner, uploadId);
  const parts: Buffer[] = [];
  try {
    for (let i = 0; i < meta.chunks; i++) {
      try {
        parts.push(await readFile(join(dirOf(uploadId), `${i}.part`)));
      } catch {
        throw new FileUploadError("Envoi incomplet : vérifiez votre connexion et redéposez le fichier.");
      }
    }
  } finally {
    if (!opts.keep) await rm(dirOf(uploadId), { recursive: true, force: true });
  }
  const bytes = Buffer.concat(parts);
  if (bytes.length !== meta.size)
    throw new FileUploadError("Envoi incomplet : vérifiez votre connexion et redéposez le fichier.");
  if (await estInfecte(bytes, owner.userId)) {
    await rm(dirOf(uploadId), { recursive: true, force: true });
    throw new FileUploadError(REFUS_VIRUS);
  }
  return { bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length), fileName: meta.fileName };
}

/**
 * Plusieurs dépôts pour un même traitement. Le total annoncé est vérifié AVANT de lire : un fichier de 100 Mo cité cinquante
 * fois remplissait la mémoire du serveur avant d'être refusé (C12-347).
 */
export async function takeUploads(
  owner: Owner,
  uploadIds: string[],
  maxTotal: number,
  opts: { keep?: boolean } = {},
): Promise<{ bytes: Uint8Array; fileName: string }[]> {
  let total = 0;
  for (const id of uploadIds) total += (await metaOf(owner, id)).size;
  if (total > maxTotal) throw new FileUploadError(`${frSize(total)} au total, ${frSize(maxTotal)} au plus.`);
  const out = [];
  for (const id of uploadIds) out.push(await takeUpload(owner, id, opts));
  return out;
}

/** « Effacer maintenant » : supprime tous les dépôts en attente de cet utilisateur dans cette organisation. */
export async function deleteOwnerUploads(owner: Owner): Promise<number> {
  let names: string[] = [];
  try {
    names = await readdir(root());
  } catch {
    return 0;
  }
  let n = 0;
  for (const id of names) {
    if (!ID_RE.test(id)) continue;
    try {
      await metaOf(owner, id);
    } catch {
      continue;
    }
    await rm(dirOf(id), { recursive: true, force: true });
    n++;
  }
  return n;
}
