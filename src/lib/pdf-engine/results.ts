/**
 * ALTAÏR PDF : fichiers produits en attente de téléchargement (v0.664). Serveur seulement.
 *
 * Seuls les fichiers dont le contrôle qualité n'est pas en échec sont gardés. Ils vivent dans le dossier temporaire du
 * serveur, au nom de l'organisation et de l'utilisateur, 30 minutes au plus, puis sont effacés : ALTAÏR ne conserve
 * aucun document traité (sauf si l'utilisateur le range lui-même dans Mes fichiers). Aucun mot de passe n'y est écrit.
 */
import { createHash, randomBytes } from "node:crypto";
import { copyFile, mkdir, readFile, link, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { dossierPartage } from "@/lib/files/dossier-partage";
import { RESULT_TTL_MS } from "./limits";
import type { QcCheck } from "./qc";

type Owner = { organizationId: string; userId: string };
export interface StoredFile {
  name: string;
  mime: string;
  size: number;
  sha256: string;
  checks: QcCheck[];
}
interface Meta extends Owner {
  createdAt: number;
  /** Outil qui a produit les fichiers. */
  tool?: string;
  files: StoredFile[];
}

const TOKEN_RE = /^[A-Za-z0-9_-]{32}$/;
const root = () => join(dossierPartage(process.env.ALTAIR_PDF_RESULTS_DIR), "altair-pdf-resultats");

/** Efface les résultats de plus de 30 minutes (appelé aussi toutes les 5 minutes par `janitor.ts`). */
export async function sweepResults(now = Date.now()) {
  let names: string[] = [];
  try {
    names = await readdir(root());
  } catch {
    return;
  }
  await Promise.all(
    names.map(async (n) => {
      try {
        if (now - (await stat(join(root(), n))).mtimeMs > RESULT_TTL_MS)
          await rm(join(root(), n), { recursive: true, force: true });
      } catch {
        /* déjà effacé */
      }
    }),
  );
}

/** Fichiers produits gardés pour une personne ; au-delà, ses plus anciens partent avant leurs 30 minutes (C12-348). */
export const RESULTS_OWNER_BYTES = 1024 * 1024 * 1024;
async function dropOldest(owner: Owner, most: number): Promise<void> {
  let kept = 0;
  // Les plus récents d'abord ; le tout dernier reste toujours.
  for (const [i, r] of (await listOwnerResults(owner)).entries()) {
    kept += r.files.reduce((n, f) => n + f.size, 0);
    if (i && kept > most) await rm(join(root(), r.token), { recursive: true, force: true });
  }
}

/** Range les fichiers produits ; rend le jeton de téléchargement (aléatoire, 32 caractères). */
export async function storeResults(
  owner: Owner,
  files: { name: string; mime: string; path: string; checks: QcCheck[] }[],
  tool?: string,
  most = RESULTS_OWNER_BYTES,
): Promise<{ token: string; files: StoredFile[] }> {
  await sweepResults();
  const token = randomBytes(24).toString("base64url");
  const dir = join(root(), token);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const stored: StoredFile[] = [];
  try {
    for (const [i, f] of files.entries()) {
      // Même fichier sous un second nom, sans copie : deux exemplaires d'un gros fichier ne tiennent pas dans la mémoire du serveur.
      await link(f.path, join(dir, String(i))).catch(() => copyFile(f.path, join(dir, String(i))));
      const data = await readFile(join(dir, String(i)));
      stored.push({
        name: f.name,
        mime: f.mime,
        size: data.length,
        sha256: createHash("sha256").update(data).digest("hex"),
        checks: f.checks,
      });
    }
    const meta: Meta = { ...owner, createdAt: Date.now(), tool, files: stored };
    await writeFile(join(dir, "meta.json"), JSON.stringify(meta), { mode: 0o600 });
  } catch (e) {
    // Disque plein au milieu : ce qui est déjà copié ne reste pas une demi-heure à le remplir.
    await rm(dir, { recursive: true, force: true });
    throw e;
  }
  await dropOldest(owner, most);
  return { token, files: stored };
}

/** Relit un fichier produit, pour son propriétaire seulement (organisation et utilisateur), avant expiration. */
export async function readResult(
  owner: Owner,
  token: string,
  index: number,
): Promise<(StoredFile & { data: Buffer }) | null> {
  if (!TOKEN_RE.test(token) || !Number.isInteger(index) || index < 0 || index > 999) return null;
  const dir = join(root(), token);
  let meta: Meta;
  try {
    meta = JSON.parse(await readFile(join(dir, "meta.json"), "utf8")) as Meta;
  } catch {
    return null;
  }
  if (meta.organizationId !== owner.organizationId || meta.userId !== owner.userId) return null;
  if (Date.now() - meta.createdAt > RESULT_TTL_MS) {
    await rm(dir, { recursive: true, force: true });
    return null;
  }
  const f = meta.files[index];
  if (!f) return null;
  try {
    return { ...f, data: await readFile(join(dir, String(index))) };
  } catch {
    return null;
  }
}

export interface RecentResult {
  token: string;
  tool: string | null;
  /** Fin de la mise à disposition (millisecondes). */
  until: number;
  files: { name: string; mime: string; size: number }[];
}

/** Fichiers encore disponibles de cet utilisateur dans cette organisation, les plus récents d'abord. */
export async function listOwnerResults(owner: Owner, now = Date.now()): Promise<RecentResult[]> {
  const names = await readdir(root()).catch(() => [] as string[]);
  const found = await Promise.all(
    names
      .filter((n) => TOKEN_RE.test(n))
      .map(async (token): Promise<RecentResult | null> => {
        const meta = await readFile(join(root(), token, "meta.json"), "utf8")
          .then((s) => JSON.parse(s) as Meta)
          .catch(() => null);
        if (!meta || meta.organizationId !== owner.organizationId || meta.userId !== owner.userId) return null;
        const until = meta.createdAt + RESULT_TTL_MS;
        if (until <= now) return null;
        return {
          token,
          tool: meta.tool ?? null,
          until,
          files: meta.files.map(({ name, mime, size }) => ({ name, mime, size })),
        };
      }),
  );
  return found.filter((r): r is RecentResult => !!r).sort((a, b) => b.until - a.until);
}

/** « Effacer maintenant » : supprime tous les fichiers produits de cet utilisateur dans cette organisation. */
export async function deleteOwnerResults(owner: Owner): Promise<number> {
  let names: string[] = [];
  try {
    names = await readdir(root());
  } catch {
    return 0;
  }
  let n = 0;
  for (const name of names) {
    if (!TOKEN_RE.test(name)) continue;
    try {
      const meta = JSON.parse(await readFile(join(root(), name, "meta.json"), "utf8")) as Meta;
      if (meta.organizationId !== owner.organizationId || meta.userId !== owner.userId) continue;
    } catch {
      continue;
    }
    await rm(join(root(), name), { recursive: true, force: true });
    n++;
  }
  return n;
}
