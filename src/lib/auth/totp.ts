/**
 * TOTP (RFC 6238, HMAC-SHA1, 6 chiffres, pas de 30 s) — compatible Google Authenticator,
 * Microsoft Authenticator, 1Password, Aegis…
 * Implémentation locale sur node:crypto : aucun service externe.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const TOTP_PERIOD = 30;
export const TOTP_DIGITS = 6;

export function base32Encode(buf: Buffer): string {
  let bits = 0,
    value = 0,
    out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0,
    value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = ALPHABET.indexOf(ch);
    if (idx < 0) throw new Error("Secret base32 invalide");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Secret de 160 bits (recommandation RFC 4226). */
export const generateTotpSecret = () => base32Encode(randomBytes(20));

export function hotp(secret: Buffer, counter: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", secret).update(msg).digest();
  const offset = h[h.length - 1]! & 0x0f;
  const code = ((h[offset]! & 0x7f) << 24) | (h[offset + 1]! << 16) | (h[offset + 2]! << 8) | h[offset + 3]!;
  return String(code % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, "0");
}

export const currentStep = (now = Date.now()) => Math.floor(now / 1000 / TOTP_PERIOD);

export const totpAt = (secretB32: string, now = Date.now()) => hotp(base32Decode(secretB32), currentStep(now));

/**
 * Vérifie un code avec une tolérance de ±1 pas (décalage d'horloge).
 * Retourne le pas accepté, ou null. Les pas ≤ lastStep sont refusés (anti-rejeu).
 */
export function verifyTotp(
  secretB32: string,
  code: string,
  opts: { now?: number; lastStep?: number | null } = {},
): number | null {
  const clean = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(clean)) return null;
  const secret = base32Decode(secretB32);
  const step = currentStep(opts.now);
  for (const s of [step - 1, step, step + 1]) {
    if (opts.lastStep != null && s <= opts.lastStep) continue;
    if (timingSafeEqual(Buffer.from(hotp(secret, s)), Buffer.from(clean))) return s;
  }
  return null;
}

/** Bon code, mais déjà utilisé (rejeu refusé) : à dire autrement qu'un code faux, le téléphone l'affiche encore (C14-278). */
export function codeDejaServi(secretB32: string, code: string, lastStep: number | null, now?: number): boolean {
  return (
    lastStep !== null &&
    verifyTotp(secretB32, code, { now, lastStep }) === null &&
    verifyTotp(secretB32, code, { now }) !== null
  );
}

export function otpauthUri(secretB32: string, account: string, issuer = "ALTAIR"): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secretB32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_PERIOD}`;
}
