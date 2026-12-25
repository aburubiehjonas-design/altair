import { describe, expect, it } from "vitest";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { unzipSync, strFromU8 } from "fflate";
import forge from "node-forge";
import { appleWalletConfig, googleWalletConfig } from "@/lib/wallet/config";
import { buildPkpass, passJson } from "@/lib/wallet/apple";
import { loyaltyObject, objectId, saveUrl, updateObject } from "@/lib/wallet/google";
import { formatCode, isCode, newCode } from "@/lib/services/marketing/loyalty-cards";
import type { WalletCard } from "@/lib/wallet/card";

const card: WalletCard = {
  id: "0b6d5f7e-1111-4222-8333-444455556666",
  code: "K7QDM2XP9A",
  establishmentId: "9a8b7c6d-1111-4222-8333-444455556666",
  establishment: "Le Bistrot",
  firstName: "Léa",
  rewardLabel: "Dessert offert",
  visitsPerReward: 10,
  progress: 3,
  available: 1,
  url: "https://altair.example/carte/K7QDM2XP9A",
};

/** Certificat auto-signé de test, emballé en .p12 comme celui d'Apple. */
function testP12(password: string) {
  const keys = forge.pki.rsa.generateKeyPair(1024);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = "01";
  cert.validity.notBefore = new Date(Date.now() - 86_400_000);
  cert.validity.notAfter = new Date(Date.now() + 86_400_000);
  const attrs = [{ name: "commonName", value: "Pass Type ID: pass.test.altair" }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const asn1 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], password, { algorithm: "3des" });
  return {
    p12: Buffer.from(forge.asn1.toDer(asn1).getBytes(), "binary").toString("base64"),
    pem: forge.pki.certificateToPem(cert),
  };
}

describe("cartes de fidélité (v0.571)", () => {
  it("numéros de carte lisibles, sans caractères ambigus", () => {
    const c = newCode();
    expect(isCode(c)).toBe(true);
    expect(c).not.toMatch(/[IO01]/);
    expect(formatCode("K7QDM2XP9A")).toBe("K7QD-M2XP-9A");
    expect(isCode("abc")).toBe(false);
  });

  it("configuration Wallet absente ou invalide : désactivée", () => {
    expect(appleWalletConfig({})).toBeNull();
    expect(googleWalletConfig({ GOOGLE_WALLET_ISSUER_ID: "123" })).toBeNull();
    expect(
      appleWalletConfig({
        APPLE_WALLET_PASS_TYPE_ID: "pass.fr.altair.fidelite",
        APPLE_WALLET_TEAM_ID: "ABCDE12345",
        APPLE_WALLET_P12: "eA==",
        APPLE_WALLET_WWDR: Buffer.from("pem").toString("base64"),
      }),
    ).toMatchObject({ passTypeId: "pass.fr.altair.fidelite", wwdrPem: "pem", p12Password: "" });
  });

  it("Apple : pass.json, manifeste et signature PKCS #7 vérifiable", async () => {
    const j = passJson(card, { passTypeId: "pass.test.altair", teamId: "ABCDE12345" });
    expect(j.storeCard.primaryFields[0]).toMatchObject({ value: "3 / 10" });
    expect(j.barcodes[0]).toMatchObject({ format: "PKBarcodeFormatQR", message: card.url });
    const { p12, pem } = testP12("secret");
    const pkpass = await buildPkpass(card, {
      passTypeId: "pass.test.altair",
      teamId: "ABCDE12345",
      p12,
      p12Password: "secret",
      wwdrPem: pem,
    });
    const files = unzipSync(new Uint8Array(pkpass));
    expect(Object.keys(files).sort()).toEqual(
      ["icon.png", "icon@2x.png", "logo.png", "logo@2x.png", "manifest.json", "pass.json", "signature"].sort(),
    );
    const manifest = JSON.parse(strFromU8(files["manifest.json"]!)) as Record<string, string>;
    expect(Object.keys(manifest)).toContain("pass.json");
    const p7 = forge.pkcs7.messageFromAsn1(
      forge.asn1.fromDer(forge.util.createBuffer(Buffer.from(files.signature!).toString("binary"))),
    ) as forge.pkcs7.PkcsSignedData;
    expect(p7.certificates.length).toBe(2);
  }, 30_000);

  it("Google : objet de fidélité et lien signé RS256", () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const cfg = {
      issuerId: "3388000000012345678",
      clientEmail: "wallet@projet.iam.gserviceaccount.com",
      privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    };
    expect(objectId(cfg, card.id)).toBe("3388000000012345678.carte_0b6d5f7e111142228333444455556666");
    expect(loyaltyObject(card, cfg)).toMatchObject({
      accountId: "K7QDM2XP9A",
      loyaltyPoints: { balance: { string: "3 / 10" } },
      barcode: { type: "QR_CODE", value: card.url },
    });
    const url = saveUrl(card, cfg, "https://altair.example", "https://altair.example/brand/icon-512.png");
    const jwt = url.replace("https://pay.google.com/gp/v/save/", "");
    const [h, b, sig] = jwt.split(".");
    expect(createVerify("RSA-SHA256").update(`${h}.${b}`).verify(publicKey, Buffer.from(sig!, "base64url"))).toBe(true);
    const payload = JSON.parse(Buffer.from(b!, "base64url").toString()) as Record<string, unknown>;
    expect(payload).toMatchObject({ aud: "google", typ: "savetowallet", origins: ["https://altair.example"] });
  });

  it("Google : la mise à jour porte aussi la récompense, avec un seul jeton pour plusieurs cartes (tour 29)", async () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const cfg = {
      issuerId: "3388000000012345678",
      clientEmail: "wallet@projet.iam.gserviceaccount.com",
      privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    };
    const calls: { url: string; body: string }[] = [];
    let refuse = false;
    const f = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: String(init.body) });
      if (url.includes("oauth2")) return Response.json({ access_token: "jeton-test" });
      return new Response("{}", { status: refuse ? 401 : 200 });
    }) as unknown as typeof fetch;
    await updateObject({ ...card, rewardLabel: "Café offert" }, cfg, f);
    await updateObject(card, cfg, f);
    expect(calls.filter((c) => c.url.includes("oauth2"))).toHaveLength(1);
    expect(JSON.parse(calls[1]!.body)).toMatchObject({
      accountName: "Léa",
      textModulesData: [{ id: "recompense", body: "Café offert" }],
    });
    // Jeton refusé : le suivant est redemandé.
    refuse = true;
    await expect(updateObject(card, cfg, f)).rejects.toThrow(/401/);
    refuse = false;
    await updateObject(card, cfg, f);
    expect(calls.filter((c) => c.url.includes("oauth2"))).toHaveLength(2);
  });
});
