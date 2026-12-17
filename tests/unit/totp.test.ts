import { describe, expect, it } from "vitest";
import { base32Decode, base32Encode, hotp, totpAt, verifyTotp, otpauthUri, currentStep } from "@/lib/auth/totp";
import { open, seal } from "@/lib/auth/secret-box";

// Vecteurs de test de la RFC 6238 (annexe B, SHA-1, secret ASCII "12345678901234567890"), tronqués à 6 chiffres.
const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890"));

describe("TOTP RFC 6238", () => {
  it.each([
    [59, "287082"],
    [1111111109, "081804"],
    [1111111111, "050471"],
    [1234567890, "005924"],
    [2000000000, "279037"],
  ])("t=%i → %s", (t, code) => {
    expect(totpAt(RFC_SECRET, t * 1000)).toBe(code);
  });

  it("vecteurs HOTP de la RFC 4226", () => {
    const k = Buffer.from("12345678901234567890");
    expect([0, 1, 2, 9].map((c) => hotp(k, c))).toEqual(["755224", "287082", "359152", "520489"]);
  });

  it("base32 aller-retour", () => {
    const b = Buffer.from([0, 1, 2, 250, 255, 7, 8]);
    expect(base32Decode(base32Encode(b))).toEqual(b);
    expect(() => base32Decode("01!")).toThrow();
  });

  it("accepte ±1 pas, refuse au-delà et les formats invalides", () => {
    const now = 1_700_000_000_000;
    const s = currentStep(now);
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, now), { now })).toBe(s);
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, now - 30_000), { now })).toBe(s - 1);
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, now + 30_000), { now })).toBe(s + 1);
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, now - 90_000), { now })).toBeNull();
    expect(verifyTotp(RFC_SECRET, "12345", { now })).toBeNull();
    expect(verifyTotp(RFC_SECRET, "abcdef", { now })).toBeNull();
  });

  it("anti-rejeu : un pas déjà utilisé est refusé", () => {
    const now = 1_700_000_000_000;
    const code = totpAt(RFC_SECRET, now);
    expect(verifyTotp(RFC_SECRET, code, { now, lastStep: currentStep(now) })).toBeNull();
  });

  it("URI otpauth", () => {
    expect(otpauthUri("ABC", "a@b.fr")).toBe(
      "otpauth://totp/ALTAIR%3Aa%40b.fr?secret=ABC&issuer=ALTAIR&algorithm=SHA1&digits=6&period=30",
    );
  });
});

describe("Chiffrement des secrets", () => {
  it("chiffre et déchiffre, chaque chiffrement est unique, refuse une altération", () => {
    const a = seal("secret"),
      b = seal("secret");
    expect(a).not.toBe(b);
    expect(open(a)).toBe("secret");
    const parts = a.split(".");
    parts[3] = Buffer.from("autre").toString("base64url");
    expect(() => open(parts.join("."))).toThrow();
  });
  it("refuse une clé absente", () => {
    const k = process.env.ALTAIR_ENCRYPTION_KEY;
    process.env.ALTAIR_ENCRYPTION_KEY = "";
    try {
      expect(() => seal("x")).toThrow(/ALTAIR_ENCRYPTION_KEY/);
    } finally {
      process.env.ALTAIR_ENCRYPTION_KEY = k;
    }
  });
});
