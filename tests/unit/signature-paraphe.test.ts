import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { renderPdf } from "@/lib/documents/pdf";
import { cleanInitials, initialsOf, parseStampImage, withEmployerSignature } from "@/lib/documents/drawn-signature";
import { testPng } from "../fixtures/png";

describe("paraphe, tampon et emplacement de la signature (v0.286)", () => {
  it("paraphe automatique : initiales du prénom et du nom", () => {
    expect(initialsOf("Jean Dupont")).toBe("J.D.");
    expect(initialsOf("DUPONT Jean")).toBe("J.D.");
    expect(initialsOf("Monsieur")).toBe("M.");
    expect(initialsOf("léa", "martin")).toBe("L.M.");
    expect(initialsOf(null)).toBe("");
  });
  it("paraphe saisi : initiales seulement", () => {
    expect(cleanInitials("  J.D. ")).toBe("J.D.");
    expect(cleanInitials("")).toBeNull();
    expect(() => cleanInitials("J.D.1")).toThrow();
    expect(() => cleanInitials("ABCDEFGHIJKLM")).toThrow();
  });
  it("tampon : PNG ou JPEG reconnu par ses octets", () => {
    expect(parseStampImage("")).toBeNull();
    expect(parseStampImage(`data:image/png;base64,${Buffer.from(testPng()).toString("base64")}`)!.mime).toBe(
      "image/png",
    );
    expect(() => parseStampImage(`data:image/jpeg;base64,${Buffer.from(testPng()).toString("base64")}`)).not.toThrow();
    expect(() => parseStampImage("data:image/png;base64,QUJD")).toThrow();
  });
  it("tampon et décalages posés dans la colonne de l'employeur ; paraphes sur chaque page", async () => {
    const blocks = [
      { kind: "para" as const, text: "Texte" },
      { kind: "signatures" as const, left: ["Pour la Société", "Jean Dupont"], right: ["Le Salarié", "Léa Martin"] },
    ];
    const stamp = { bytes: testPng(200, 90), mime: "image/png" };
    const out = withEmployerSignature(blocks, testPng(), new Date("2026-12-08T17:42:10Z"), {
      stamp,
      signatureOffset: { dx: 30, dy: -5 },
      stampOffset: { dx: -999, dy: 0 },
    });
    expect(out[1]).toMatchObject({ leftStamp: stamp, leftOffset: { dx: 30, dy: -5 } });
    const without = await renderPdf(blocks, { title: "t", author: "a" });
    const withAll = await renderPdf(out, { title: "t", author: "a", initials: "J.D. · L.M." });
    expect(withAll.length).toBeGreaterThan(without.length);
    expect((await PDFDocument.load(withAll)).getPageCount()).toBe(1);
    expect(withEmployerSignature(blocks, null)).toBe(blocks);
  });
});
