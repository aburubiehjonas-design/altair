/**
 * Chiffrement des secrets applicatifs au repos (AES-256-GCM).
 * Clé : ALTAIR_ENCRYPTION_KEY (64 caractères hexadécimaux), générée sur le serveur par deploy.sh, jamais versionnée.
 *
 * Rotation (SEC-010) : les formats v1.<iv>.<tag>.<chiffré> et v2.<identifiant>.<iv>.<tag>.<chiffré> (base64url, identifiant =
 * empreinte publique de la clé, 8 caractères) sont lus tous les deux, avec la clé courante ou une ancienne clé.
 * Cette version ÉCRIT ENCORE v1 (retour arrière : l'image précédente ne lit que v1) ; v2 s'écrit avec
 * ALTAIR_SECRET_FORMAT=v2, et deviendra le format par défaut quand le retour arrière vers une image v1 ne sera plus utile. Pour changer de clé : la nouvelle dans ALTAIR_ENCRYPTION_KEY, l'ancienne dans
 * ALTAIR_ENCRYPTION_KEYS_OLD (liste séparée par des virgules), puis `scripts/rotate-encryption-key.ts` rechiffre tout
 * avec la nouvelle ; l'ancienne peut ensuite être retirée (docs/exploitation/RUNBOOK.md, « Changer la clé de chiffrement »).
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const HEX = /^[0-9a-f]{64}$/i;

/** Empreinte publique d'une clé (ne permet pas de la retrouver) : sert à choisir la bonne clé au déchiffrement. */
export const keyId = (k: Buffer) => createHash("sha256").update(k).digest("hex").slice(0, 8);

function current(): Buffer {
  const hex = process.env.ALTAIR_ENCRYPTION_KEY ?? "";
  if (!HEX.test(hex))
    throw new Error("ALTAIR_ENCRYPTION_KEY absente ou invalide (64 caractères hexadécimaux attendus).");
  return Buffer.from(hex, "hex");
}

/** Clé courante d'abord, puis les anciennes encore acceptées en lecture. */
function keyring(): Buffer[] {
  const old = (process.env.ALTAIR_ENCRYPTION_KEYS_OLD ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => HEX.test(s))
    .map((s) => Buffer.from(s, "hex"));
  const cur = current();
  return [cur, ...old.filter((k) => !k.equals(cur))];
}

export const encryptionAvailable = () => HEX.test(process.env.ALTAIR_ENCRYPTION_KEY ?? "");

/** Format écrit : v1 par défaut dans cette version (lisible par l'image précédente), v2 si ALTAIR_SECRET_FORMAT=v2. */
export const writeFormat = (env: Record<string, string | undefined> = process.env): "v1" | "v2" =>
  (env.ALTAIR_SECRET_FORMAT ?? "").trim() === "v2" ? "v2" : "v1";

export function seal(plain: string): string {
  const k = current();
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k, iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  const body = [iv.toString("base64url"), c.getAuthTag().toString("base64url"), enc.toString("base64url")];
  return writeFormat() === "v2" ? ["v2", keyId(k), ...body].join(".") : ["v1", ...body].join(".");
}

/**
 * Audit cyber du 20/12/2026 (CX-02) : l'étiquette GCM doit faire 16 octets et le vecteur 12. Sans ce contrôle, Node accepte une
 * étiquette tronquée (4 octets) : un secret falsifié en base aurait alors 1 chance sur 2³² d'être accepté au lieu de 2¹²⁸.
 */
function decrypt(k: Buffer, iv: string, tag: string, enc: string): string {
  const ivB = Buffer.from(iv, "base64url"),
    tagB = Buffer.from(tag, "base64url");
  if (ivB.length !== 12 || tagB.length !== 16) throw new Error("Secret chiffré illisible");
  const d = createDecipheriv("aes-256-gcm", k, ivB, { authTagLength: 16 });
  d.setAuthTag(tagB);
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
      try {
        return decrypt(k, iv, tag, enc);
      } catch {
        /* clé suivante */
      }
    }
    throw new Error("Secret chiffré illisible");
  }
  throw new Error("Secret chiffré illisible");
}

/** Vrai si le secret n'est pas chiffré avec la clé courante au format écrit (à rechiffrer lors d'une rotation). */
export function needsReseal(sealed: string): boolean {
  const parts = sealed.split(".");
  const k = current();
  if (parts[0] === "v2" && parts.length === 5) return writeFormat() !== "v2" || parts[1] !== keyId(k);
  if (parts[0] === "v1" && parts.length === 4 && parts.every(Boolean)) {
    if (writeFormat() === "v2") return true;
    // v1 sans identifiant : à rechiffrer seulement s'il ne s'ouvre pas avec la clé courante.
    try {
      decrypt(k, parts[1]!, parts[2]!, parts[3]!);
      return false;
    } catch {
      return true;
    }
  }
  return true;
}
