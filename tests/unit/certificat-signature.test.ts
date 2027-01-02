import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { extractText, getDocumentProxy } from "../aides/texte-pdf";
import { DrawnSignatureError, parseDrawnSignature, parseStampImage, pngIntact } from "@/lib/documents/drawn-signature";
import { sealSignedPdf, type SealInput } from "@/lib/documents/sign";
import { testPng } from "../fixtures/png";

const dataUrl = (b: Uint8Array) => `data:image/png;base64,${Buffer.from(b).toString("base64")}`;
const vide = async () => {
  const doc = await PDFDocument.create();
  doc.addPage();
  return doc.save();
};
const certificat = async (plus: Partial<SealInput>) => {
  const pdf = await sealSignedPdf(await vide(), {
    requestId: "00000000-0000-0000-0000-000000000001",
    title: "Contrat fictif",
    originalSha256: "0".repeat(64),
    issuer: "Société fictive",
    sentAt: new Date("2026-12-01T10:00:00Z"),
    signer: { name: "Léa Martin", typedName: "Léa Martin", email: "lea@exemple.test" },
    signedAt: new Date("2026-12-02T10:00:00Z"),
    ip: "192.0.2.1",
    userAgent: "essai",
    events: [{ at: "2026-12-02T10:00:00Z", event: "signature", ip: "192.0.2.1" }],
    proof: "code",
    drawing: testPng(),
    ...plus,
  });
  return (await extractText(await getDocumentProxy(new Uint8Array(pdf)), { mergePages: true })).text;
};

describe("signature tracée arrivée entière (C12-130)", () => {
  it("un PNG coupé ou abîmé est refusé, avec un en-tête pourtant juste", () => {
    const png = testPng();
    expect(pngIntact(png)).toBe(true);
    for (const at of [40, 60, png.length - 12, png.length - 1]) {
      const cut = png.slice(0, at);
      expect(pngIntact(cut)).toBe(false);
      expect(() => parseDrawnSignature(dataUrl(cut))).toThrow(DrawnSignatureError);
      expect(() => parseStampImage(dataUrl(cut))).toThrow(/incomplet/);
    }
    const damaged = png.slice();
    damaged[50] = damaged[50]! ^ 0xff;
    expect(() => parseDrawnSignature(dataUrl(damaged))).toThrow(/incomplète/);
  });

  it("un tampon trop grand pour être dessiné sur un PDF est refusé au choix, pas oublié sur les contrats", () => {
    expect(parseStampImage(dataUrl(testPng(600, 300)))?.mime).toBe("image/png");
    expect(() => parseStampImage(dataUrl(testPng(4000, 3500)))).toThrow(/trop grand/);
  });
});

describe("certificat de signature (C12-131)", () => {
  it("dit la preuve réelle : code reçu par e-mail, ou compte connecté", async () => {
    const parCode = await certificat({ proof: "code" });
    expect(parCode).toContain("code à usage unique");
    expect(parCode).toContain("Lu et approuvé");
    const parCompte = await certificat({ proof: "compte" });
    expect(parCompte).toContain("connecté à son compte personnel");
    expect(parCompte).not.toContain("code à usage unique");
    expect(parCompte).not.toContain("Lu et approuvé");
  });

  it("la ligne « Document signé » reste sur le certificat après de nombreux gestes, et les étapes omises sont dites", async () => {
    const events = [
      ...Array.from({ length: 60 }, (_, i) => ({
        at: new Date(Date.UTC(2026, 11, 1, 10, i)).toISOString(),
        event: "lecture",
        ip: "192.0.2.1",
      })),
      { at: "2026-12-02T10:00:00Z", event: "signature", ip: "192.0.2.1" },
    ];
    const text = await certificat({
      events,
      title: "Titre très long de document fictif ".repeat(8),
      userAgent: "x ".repeat(90),
    });
    expect(text).toContain("Document signé");
    expect(text).toMatch(/\d+ étapes plus anciennes non reprises ici/);
  });
});
