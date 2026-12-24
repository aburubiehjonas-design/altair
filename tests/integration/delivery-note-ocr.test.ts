import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ocrAvailable, ocrBest, ocrDocument } from "@/lib/ocr/tesseract";
import { parseDeliveryNoteText, readQuality } from "@/lib/ocr/delivery-note-text";

// Vraie lecture Tesseract (installé dans l'image du serveur) : sautée si le programme est absent de la machine de test.
const real = async () => {
  const prev = process.env.ALTAIR_OCR_TRANSPORT;
  delete process.env.ALTAIR_OCR_TRANSPORT;
  const ok = await ocrAvailable();
  process.env.ALTAIR_OCR_TRANSPORT = prev;
  return ok;
};
const hasTesseract = await real();

describe.skipIf(!hasTesseract)("OCR local (Tesseract)", () => {
  it("photo de bon de livraison : quatre lignes, prix et montants exacts", async () => {
    const prev = process.env.ALTAIR_OCR_TRANSPORT;
    delete process.env.ALTAIR_OCR_TRANSPORT;
    try {
      const text = await ocrDocument(readFileSync("tests/fixtures/bon-de-livraison-photo.jpg"), "image/jpeg");
      const r = parseDeliveryNoteText(text, ["Beurre doux", "Lait entier", "Œufs", "Crème fraîche"]);
      expect(r.number).toBe("BL-2026-0457");
      expect(r.lines.map((l) => [l.quantity, l.unitPriceHt, l.lineHt])).toEqual([
        ["5", "8.4", "42"],
        ["24", "1.1", "26.4"],
        ["90", "0.25", "22.5"],
        ["3", "4.8", "14.4"],
      ]);
    } finally {
      process.env.ALTAIR_OCR_TRANSPORT = prev;
    }
  }, 60_000);

  it("tableau aux cases tracées, photo penchée : aucune ligne perdue (C03-156)", async () => {
    const prev = process.env.ALTAIR_OCR_TRANSPORT;
    delete process.env.ALTAIR_OCR_TRANSPORT;
    try {
      const names = ["Mozzarella 125g", "Parmesan râpé", "Yaourt nature"];
      const read = (t: string) => parseDeliveryNoteText(t, names);
      const text = await ocrBest(
        readFileSync("tests/fixtures/bon-de-livraison-cases-penche.jpg"),
        "image/jpeg",
        (t) => readQuality(read(t), names),
        6,
      );
      expect(read(text).lines.map((l) => [l.quantity, l.unitPriceHt, l.lineHt])).toEqual([
        ["32", "0.79", "25.28"],
        ["5", "14.3", "71.5"],
        ["72", "0.21", "15.12"],
      ]);
    } finally {
      process.env.ALTAIR_OCR_TRANSPORT = prev;
    }
  }, 60_000);
});

describe("OCR simulé", () => {
  it("texte après le marqueur, sinon vide", async () => {
    expect(await ocrDocument(Buffer.from("xxALTAIR-OCR:Beurre 5 kg"), "image/png")).toBe("Beurre 5 kg");
    expect(await ocrDocument(Buffer.from("rien"), "image/png")).toBe("");
  });
});
