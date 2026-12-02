import { afterEach, describe, expect, it } from "vitest";
import { createCipheriv, randomBytes } from "node:crypto";
import { keyId, needsReseal, open, seal } from "@/lib/auth/secret-box";

const A = "a".repeat(64), B = "b".repeat(64);
const saved = { k: process.env.ALTAIR_ENCRYPTION_KEY, o: process.env.ALTAIR_ENCRYPTION_KEYS_OLD };
afterEach(() => { process.env.ALTAIR_ENCRYPTION_KEY = saved.k; process.env.ALTAIR_ENCRYPTION_KEYS_OLD = saved.o; });
const use = (k: string, old = "") => { process.env.ALTAIR_ENCRYPTION_KEY = k; process.env.ALTAIR_ENCRYPTION_KEYS_OLD = old; };

/** Ancien format v1 (avant SEC-010), fabriqué comme l'ancien code le faisait. */
function sealV1(plain: string, hex: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", Buffer.from(hex, "hex"), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), enc.toString("base64url")].join(".");
}

describe("secrets chiffrés et rotation de clé (SEC-010)", () => {
  it("format v2 avec l'identifiant public de la clé, aller-retour", () => {
    use(A);
    const s = seal("JBSWY3DPEHPK3PXP");
    expect(s.split(".")).toHaveLength(5);
    expect(s.split(".")[1]).toBe(keyId(Buffer.from(A, "hex")));
    expect(s).not.toContain(A);
    expect(open(s)).toBe("JBSWY3DPEHPK3PXP");
    expect(needsReseal(s)).toBe(false);
  });

  it("après rotation : l'ancien secret reste lisible avec l'ancienne clé déclarée, puis est rechiffré", () => {
    use(A);
    const old = seal("FR7612345"), v1 = sealV1("ancien", A);
    use(B, A);
    expect(open(old)).toBe("FR7612345");
    expect(open(v1)).toBe("ancien");
    expect(needsReseal(old)).toBe(true);
    expect(needsReseal(v1)).toBe(true);
    const re = seal(open(old));
    expect(needsReseal(re)).toBe(false);
    // Ancienne clé retirée : le secret rechiffré reste lisible, l'ancien ne l'est plus (message explicite).
    use(B);
    expect(open(re)).toBe("FR7612345");
    expect(() => open(old)).toThrow(/clé inconnue/);
    expect(() => open(v1)).toThrow(/illisible/);
  });

  it("secret altéré ou mal formé refusé", () => {
    use(A);
    const s = seal("x").split(".");
    s[4] = Buffer.from("autre").toString("base64url");
    expect(() => open(s.join("."))).toThrow();
    expect(() => open("v9.a.b.c")).toThrow(/illisible/);
  });
});
