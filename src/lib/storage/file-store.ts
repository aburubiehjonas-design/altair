/**
 * Stockage des fichiers hors de la base (audit d'architecture ARC-01, v0.624) : PRÊT MAIS ÉTEINT.
 *
 * Aujourd'hui, photos, PDF et signatures restent dans PostgreSQL (colonnes bytea) : c'est le mode « base », le seul
 * actif tant que ALTAIR_FILE_STORAGE ne vaut pas « s3 ». Le mode « s3 » parle à un stockage objet compatible S3
 * (Backblaze B2, Cloudflare R2, OVH, Scaleway…) avec une signature AWS v4 écrite ici, sans dépendance de plus.
 * Aucun écran ni service ne l'utilise encore : le choix du stockage reviendra à Jonas, puis le déplacement des fichiers
 * se fera table par table (en commençant par les photos d'étiquettes et de pointage), en deux temps.
 */
import { createHash, createHmac } from "node:crypto";

export type S3Config = {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};
export type FileStorageConfig = { mode: "base" } | ({ mode: "s3" } & S3Config);

/** Réglage lu dans l'environnement : « base » par défaut, « s3 » seulement si tout est renseigné. */
export function fileStorageConfig(env: Record<string, string | undefined> = process.env): FileStorageConfig {
  if ((env.ALTAIR_FILE_STORAGE ?? "base").trim().toLowerCase() !== "s3") return { mode: "base" };
  const v = (k: string) => (env[k] ?? "").trim();
  const cfg = {
    endpoint: v("ALTAIR_FILE_S3_ENDPOINT").replace(/\/+$/, ""),
    region: v("ALTAIR_FILE_S3_REGION") || "auto",
    bucket: v("ALTAIR_FILE_S3_BUCKET"),
    accessKeyId: v("ALTAIR_FILE_S3_ACCESS_KEY"),
    secretAccessKey: v("ALTAIR_FILE_S3_SECRET_KEY"),
  };
  if (!/^https:\/\/[^/]+$/.test(cfg.endpoint) || !cfg.bucket || !cfg.accessKeyId || !cfg.secretAccessKey)
    throw new Error("ALTAIR_FILE_STORAGE=s3 : endpoint https, bucket, clé d'accès et clé secrète obligatoires.");
  return { mode: "s3", ...cfg };
}

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const hmac = (key: Buffer | string, data: string) => createHmac("sha256", key).update(data).digest();
const encodeKey = (key: string) => key.split("/").map(encodeURIComponent).join("/");

/** Signature AWS v4 d'une requête S3 (en-têtes à ajouter). `now` : horloge injectable pour les tests. */
export function signS3Request(
  cfg: S3Config,
  req: { method: string; host: string; path: string; headers?: Record<string, string>; payloadHash: string },
  now: Date = new Date(),
): Record<string, string> {
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const day = amzDate.slice(0, 8);
  const headers: Record<string, string> = {
    host: req.host,
    "x-amz-content-sha256": req.payloadHash,
    "x-amz-date": amzDate,
    ...Object.fromEntries(Object.entries(req.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v.trim()])),
  };
  const names = Object.keys(headers).sort();
  const canonical = [
    req.method,
    req.path,
    "",
    ...names.map((n) => `${n}:${headers[n]}`),
    "",
    names.join(";"),
    req.payloadHash,
  ].join("\n");
  const scope = `${day}/${cfg.region}/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonical)].join("\n");
  const kDate = hmac(`AWS4${cfg.secretAccessKey}`, day);
  const kSigning = hmac(hmac(hmac(kDate, cfg.region), "s3"), "aws4_request");
  const signature = createHmac("sha256", kSigning).update(toSign).digest("hex");
  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}`,
  };
}

export type FileStore = {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  remove(key: string): Promise<void>;
};

/** Magasin S3 (chemin « endpoint/bucket/clé »). `fetchImpl` injectable pour les tests. */
export function s3FileStore(cfg: S3Config, fetchImpl: typeof fetch = fetch): FileStore {
  const host = new URL(cfg.endpoint).host;
  const call = async (method: string, key: string, body?: Uint8Array, contentType?: string) => {
    if (!/^[\w.\-/]+$/.test(key) || key.includes("..")) throw new Error("Clé de fichier invalide.");
    const path = `/${encodeURIComponent(cfg.bucket)}/${encodeKey(key)}`;
    const headers = signS3Request(cfg, {
      method,
      host,
      path,
      headers: contentType ? { "content-type": contentType } : {},
      payloadHash: sha256(body ?? ""),
    });
    delete headers.host;
    return fetchImpl(`${cfg.endpoint}${path}`, {
      method,
      headers,
      body: body ? Buffer.from(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
  };
  return {
    async put(key, bytes, contentType) {
      const r = await call("PUT", key, bytes, contentType);
      if (!r.ok) throw new Error(`Stockage : envoi refusé (${r.status}).`);
    },
    async get(key) {
      const r = await call("GET", key);
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`Stockage : lecture refusée (${r.status}).`);
      return new Uint8Array(await r.arrayBuffer());
    },
    async remove(key) {
      const r = await call("DELETE", key);
      if (!r.ok && r.status !== 404) throw new Error(`Stockage : suppression refusée (${r.status}).`);
    },
  };
}

/** Magasin actif : null en mode « base » (les fichiers restent dans PostgreSQL, comportement actuel). */
export function activeFileStore(env: Record<string, string | undefined> = process.env): FileStore | null {
  const cfg = fileStorageConfig(env);
  return cfg.mode === "s3" ? s3FileStore(cfg) : null;
}
