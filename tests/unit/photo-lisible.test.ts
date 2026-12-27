import { createCanvas } from "@napi-rs/canvas";
import { readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";
import { OcrError, ocrDocument } from "@/lib/ocr/tesseract";
import { aVerifier, contenuReconnu, pdfCoupe, photosSeulement, trierPhotos } from "@/lib/web/photo-lisible";

/** C11-147 et C11-148 : photo coupée gardée sans un mot, fichier texte nommé .jpg annoncé comme « Photo prise ». */
const canvas = createCanvas(80, 60);
canvas.getContext("2d").fillRect(5, 5, 40, 30);
const jpeg = new Uint8Array(canvas.toBuffer("image/jpeg")),
  png = new Uint8Array(canvas.toBuffer("image/png"));
const f = (name: string, type: string, b: Uint8Array | string) => new File([b as BlobPart], name, { type });

describe("photos vérifiées dès leur choix", () => {
  it("garde les photos entières, les PDF et les autres fichiers", async () => {
    const files = [
      f("a.jpg", "image/jpeg", jpeg),
      f("b.png", "image/png", png),
      f("c.pdf", "application/pdf", "%PDF-1.4"),
      f("d.csv", "text/csv", "nom;prix"),
      f("scan.jpg", "image/jpeg", "%PDF-1.4"),
      f("iphone.jpg", "image/jpeg", "\0\0\0\x18ftypheic\0\0\0\0"),
    ];
    expect(await trierPhotos(files)).toEqual({ bonnes: files, message: null });
  });

  it("retire la photo coupée, vide ou d'un autre format, et la nomme", async () => {
    const coupee = f("etiquette.jpg", "image/jpeg", jpeg.subarray(0, jpeg.length - 60)),
      texte = f("note.jpg", "image/jpeg", "bonjour, ceci est un texte"),
      vide = f("vide.png", "", ""),
      bonne = f("a.jpg", "image/jpeg", jpeg);
    expect((await trierPhotos([coupee])).message).toBe(
      "« etiquette.jpg » : la photo est incomplète (copie interrompue). Reprenez-la depuis l'appareil d'origine.",
    );
    expect((await trierPhotos([texte])).message).toContain("n'est pas une photo lisible");
    expect((await trierPhotos([vide])).message).toContain("le fichier est vide");
    const r = await trierPhotos([coupee, bonne, texte]);
    expect(r.bonnes).toEqual([bonne]);
    expect(r.message).toMatch(/^2 fichiers .*« etiquette.jpg », « note.jpg »/);
  });

  it("ne lit que ce qui est annoncé comme une photo", () => {
    expect(aVerifier([f("a.csv", "text/csv", "x")])).toBe(false);
    expect(aVerifier([f("a.JPG", "", "x")])).toBe(true);
    expect(aVerifier(null)).toBe(false);
    expect(contenuReconnu(new Uint8Array())).toBe(false);
  });

  it("un PDF coupé est refusé, un PDF entier ou avec une suite passe (C11-151)", async () => {
    const doc = await PDFDocument.create();
    doc.addPage().drawText("Contrat signé");
    const entier = await doc.save({ useObjectStreams: false });
    const o = (t: string) => new TextEncoder().encode(t);
    expect(pdfCoupe(entier)).toBe(false);
    expect(pdfCoupe(entier.subarray(0, Math.floor(entier.length / 2)))).toBe(true);
    expect(pdfCoupe(new Uint8Array([...entier, ...new Uint8Array(100_000)]))).toBe(false);
    expect(pdfCoupe(o("%PDF-1.4\n%fictif\n"))).toBe(false);
    expect(pdfCoupe(o("bonjour"))).toBe(false);
    const r = await trierPhotos([f("bail.pdf", "application/pdf", entier.subarray(0, 300))]);
    expect(r.message).toBe(
      "« bail.pdf » : le document est incomplet (copie interrompue). Déposez à nouveau le fichier d'origine.",
    );
    expect(readFileSync("src/app/(app)/altair-pdf/outil.tsx", "utf8")).toContain("data-fichier-abime");
  });

  it("dans un champ réservé aux photos, un PDF ou un texte est refusé, un logo SVG passe", async () => {
    expect(["image/*", "image/jpeg,image/png", ".jpg, .png"].map(photosSeulement)).toEqual([true, true, true]);
    expect(["", "application/pdf,image/*", ".csv,.jpg"].map(photosSeulement)).toEqual([false, false, false]);
    const svg = f("logo.svg", "image/svg+xml", "<svg/>");
    const r = await trierPhotos([f("a.pdf", "application/pdf", "%PDF-1.4"), f("n.rtf", "", "{rtf"), svg], true);
    expect(r.bonnes).toEqual([svg]);
  });

  it("import d'un fichier qui n'est pas une image : la lecture ne dit plus « trop grande » (C11-149)", async () => {
    vi.stubEnv("ALTAIR_OCR_TRANSPORT", "");
    const lire = ocrDocument(new TextEncoder().encode("bonjour ".repeat(50)), "image/jpeg");
    await expect(lire).rejects.toThrow(OcrError);
    await expect(lire).rejects.toThrow(/n'est pas une image lisible/);
    vi.unstubAllEnvs();
  });

  it("la page n'apprend le choix qu'après la vérification, et le dépôt à la souris suit la même règle", () => {
    const garde = readFileSync("src/components/ui/file-weight-guard.tsx", "utf8");
    expect(garde.indexOf("aVerifier(x.files")).toBeLessThan(garde.indexOf("if (!concerne(x)) return;"));
    expect(readFileSync("src/app/(app)/administratif/documents/depot-etat.ts", "utf8")).toContain("await trierPhotos(");
  });
});
