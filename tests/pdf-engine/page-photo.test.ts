import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { pdfPagePhoto } from "@/lib/pdf-engine/page-photo";

describe("page d'un PDF montrée en image dans l'application", () => {
  it("rend chaque page, et rien au-delà de la dernière ou pour un fichier abîmé", async () => {
    const doc = await PDFDocument.create();
    for (const t of ["Bon de livraison", "Suite"]) doc.addPage([595, 842]).drawText(t, { x: 50, y: 780 });
    const pdf = await doc.save();
    for (const n of [1, 2]) expect([...(await pdfPagePhoto(pdf, n))!.subarray(0, 2)]).toEqual([0xff, 0xd8]);
    expect(await pdfPagePhoto(pdf, 3)).toBeNull();
    expect(await pdfPagePhoto(new TextEncoder().encode("%PDF-1.4 abîmé"), 1)).toBeNull();
  });
});
