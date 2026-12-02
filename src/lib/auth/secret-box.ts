/**
 * Chiffrement des secrets applicatifs au repos (AES-256-GCM).
 * Clé : ALTAIR_ENCRYPTION_KEY (64 caractères hexadécimaux), générée sur le serveur par deploy.sh, jamais versionnée.
 *
 * Rotation (SEC-010) : chaque secret porte l'identifiant de la clé qui l'a chiffré (empreinte publique, 8 caractères).
 * Format stocké : v2.<identifiant>.<iv>.<tag>.<chiffré> (base64url). L'ancien format v1.<iv>.<tag>.<chiffré> (sans
 * identifiant) reste lisible. Pour changer de clé : la nouvelle dans ALTAIR_ENCRYPTION_KEY, l'ancienne dans
 * ALTAIR_ENCRYPTION_KEYS_OLD (liste séparée par des virgules), puis `scripts/rotate-encryption-key.ts` rechiffre tout
 * avec la nouvelle ; l'ancienne peut ensuite être retirée (RUNBOOK.md, « Changer la clé de chiffrement »).
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const HEX = /^[0-9a-f]{64}$/i;

/** Empreinte publique d'une clé (ne permet pas de la retrouver) : sert à choisir la bonne clé au déchiffrement. */
export const keyId = (k: Buffer) => createHash("sha256").update(k).digest("hex").slice(0, 8);

function current(): Buffer {
  const hex = process.env.ALTAIR_ENCRYPTION_KEY ?? "";
  if (!HEX.test(hex)) throw new Error("ALTAIR_ENCRYPTION_KEY absente ou invalide (64 caractères hexadécimaux attendus).");
  return Buffer.from(hex, "hex");
}

/** Clé courante d'abord, puis les anciennes encore acceptées en lecture. */
function keyring(): Buffer[] {
  const old = (process.env.ALTAIR_ENCRYPTION_KEYS_OLD ?? "").split(",").map((s) => s.trim()).filter((s) => HEX.test(s)).map((s) => Buffer.from(s, "hex"));
  const cur = current();
  return [cur, ...old.filter((k) => !k.equals(cur))];
}

export const encryptionAvailable = () => HEX.test(process.env.ALTAIR_ENCRYPTION_KEY ?? "");

export function seal(plain: string): string {
  const k = current();
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k, iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v2", keyId(k), iv.toString("base64url"), c.getAuthTag().toString("base64url"), enc.toString("base64url")].join(".");
}

function decrypt(k: Buffer, iv: string, tag: string, enc: string): string {
  const d = createDecipheriv("aes-256-gcm", k, Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(enc, "base64url")), d.final()]).toString("utf8");
}

export function open(sealed: string): string {
  const parts = sealed.split(".");
  if (parts[0] === "v2" && parts.length === 5 && parts.every(Boolean)) {
    const [, kid, iv, tag, enc] = parts as [string, string, string, string, string];
    const k = keyring().find((x) => keyId(x) === kid);
    if (!k) throw new Error("Secret chiffré avec une clé inconnue (ancienne clé retirée trop tôt ?)");
    return decrypt(k, iv, tag, enc);
  }
  if (parts[0] === "v1" && parts.length === 4 && parts.every(Boolean)) {
    const [, iv, tag, enc] = parts as [string, string, string, string];
    // Sans identifiant : chaque clé connue est essayée, l'authentification GCM écarte les mauvaises.
    for (const k of keyring()) {
      try { return decrypt(k, iv, tag, enc); } catch { /* clé suivante */ }
    }
    throw new Error("Secret chiffré illisible");
  }
  throw new Error("Secret chiffré illisible");
}

/** Vrai si le secret n'est pas chiffré avec la clé courante au format actuel (à rechiffrer lors d'une rotation). */
export function needsReseal(sealed: string): boolean {
  const parts = sealed.split(".");
  return !(parts[0] === "v2" && parts[1] === keyId(current()));
}
