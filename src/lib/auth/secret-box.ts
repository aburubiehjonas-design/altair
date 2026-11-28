/**
 * Chiffrement des secrets applicatifs au repos (AES-256-GCM).
 * Clé : ALTAIR_ENCRYPTION_KEY (64 caractères hexadécimaux), générée sur le serveur par deploy.sh,
 * jamais versionnée. Format stocké : v1.<iv>.<tag>.<chiffré> (base64url).
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

function key(): Buffer {
  const hex = process.env.ALTAIR_ENCRYPTION_KEY ?? "";
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error("ALTAIR_ENCRYPTION_KEY absente ou invalide (64 caractères hexadécimaux attendus).");
  return Buffer.from(hex, "hex");
}

export const encryptionAvailable = () => /^[0-9a-f]{64}$/i.test(process.env.ALTAIR_ENCRYPTION_KEY ?? "");

export function seal(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), enc.toString("base64url")].join(".");
}

export function open(sealed: string): string {
  const [v, iv, tag, enc] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || !enc) throw new Error("Secret chiffré illisible");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(enc, "base64url")), d.final()]).toString("utf8");
}
