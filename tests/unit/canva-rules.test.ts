import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { CANVA_FORMATS, canvaFormatsFor, editUrlWithCorrelation, importTitle, isCanvaDownloadUrl, isCorrelation, newCorrelation, verifyReturnJwt } from "@/lib/canva/rules";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256" };
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
function jwt(payload: Record<string, unknown>, kid = "k1") {
  const head = b64({ alg: "RS256", kid, typ: "JWT" }), body = b64(payload);
  return `${head}.${body}.${sign("RSA-SHA256", Buffer.from(`${head}.${body}`), privateKey).toString("base64url")}`;
}
const now = new Date("2026-12-08T15:00:00Z");
const exp = Math.floor(now.getTime() / 1000) + 3600;

describe("Canva v0.279 : règles", () => {
  it("formats dans les limites de Canva (40 à 8 000 px, 25 millions de pixels), par usage", () => {
    for (const f of CANVA_FORMATS) {
      expect(f.width).toBeGreaterThanOrEqual(40); expect(f.height).toBeGreaterThanOrEqual(40);
      expect(f.width).toBeLessThanOrEqual(8000); expect(f.height).toBeLessThanOrEqual(8000);
      expect(f.width * f.height).toBeLessThanOrEqual(25_000_000);
    }
    expect(canvaFormatsFor("carte").map((f) => f.code)).toContain("a4_portrait");
    expect(canvaFormatsFor("carte").map((f) => f.code)).not.toContain("story");
    expect(canvaFormatsFor("affiche").map((f) => f.code)).toContain("story");
  });

  it("clé de corrélation courte et sûre, ajoutée à l'adresse de l'éditeur Canva seulement", () => {
    const c = newCorrelation();
    expect(isCorrelation(c)).toBe(true);
    expect(c.length).toBeLessThanOrEqual(50);
    expect(editUrlWithCorrelation("https://www.canva.com/design/D1/edit?token=a", c)).toBe(`https://www.canva.com/design/D1/edit?token=a&correlation_state=${c}`);
    expect(() => editUrlWithCorrelation("https://evil.example/design", c)).toThrow();
    expect(isCanvaDownloadUrl("https://export-download.canva.com/x.pdf")).toBe(true);
    expect(isCanvaDownloadUrl("https://canva.com.evil.example/x.pdf")).toBe(false);
    expect(isCanvaDownloadUrl("http://export-download.canva.com/x.pdf")).toBe(false);
    expect(Buffer.from(importTitle("Carte d'été"), "base64").toString("utf8")).toBe("Carte d'été");
  });

  it("jeton de retour : signature, destinataire, type, expiration et clé de corrélation vérifiés", () => {
    const cs = newCorrelation();
    const ok = verifyReturnJwt(jwt({ aud: "client-1", sub: "U1", team_id: "T1", type: "rti", exp, correlation_state: cs }), [jwk], "client-1", now);
    expect(ok).toMatchObject({ correlationState: cs, userId: "U1", teamId: "T1" });
    expect(() => verifyReturnJwt(jwt({ aud: "autre", type: "rti", exp, correlation_state: cs }), [jwk], "client-1", now)).toThrow(/autre application/);
    expect(() => verifyReturnJwt(jwt({ aud: "client-1", type: "rti", exp: exp - 7200, correlation_state: cs }), [jwk], "client-1", now)).toThrow(/expiré/);
    expect(() => verifyReturnJwt(jwt({ aud: "client-1", type: "rti", exp }), [jwk], "client-1", now)).toThrow(/référence/);
    const forged = jwt({ aud: "client-1", type: "rti", exp, correlation_state: cs }).split(".");
    forged[1] = b64({ aud: "client-1", type: "rti", exp, correlation_state: newCorrelation() });
    expect(() => verifyReturnJwt(forged.join("."), [jwk], "client-1", now)).toThrow(/Signature/);
    const other = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ format: "jwk" });
    expect(() => verifyReturnJwt(jwt({ aud: "client-1", type: "rti", exp, correlation_state: cs }), [{ ...other, kid: "k1" }], "client-1", now)).toThrow(/Signature/);
  });
});
