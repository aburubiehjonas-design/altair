import { describe, expect, it } from "vitest";
import { parMorceaux } from "@/lib/services/haccp/haccp-dossier-commun";
import { oilBlocks, receptionBlocks } from "@/lib/services/haccp/haccp-dossier-registres";
import type { DossierRows } from "@/lib/services/haccp/haccp-dossier-lecture";
import { foreignLetters, pdfPen } from "@/lib/documents/pdf-scripts";
import { PDFDocument, StandardFonts } from "pdf-lib";

/** C10-171 : un registre préparé par morceaux est le même, à la ligne près, que préparé d'un trait. */
const quand = (i: number) => new Date(Date.UTC(2026, 0, 1, 8) + i * 3_600_000);
const huiles = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    check: {
      checkedAt: quand(i),
      createdAt: quand(i),
      kind: "test",
      temperature: "175",
      polarPct: "12.5",
      conform: i % 7 > 0,
      correctiveAction: null,
      comment: `n° ${i}`,
      cancelledAt: null,
      cancelReason: null,
    },
    fryer: `Bac ${i % 3}`,
    by: "Équipier fictif",
  }));
const receptions = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    control: {
      receivedAt: quand(i),
      supplierName: `Fournisseur ${i}`,
      deliveryNote: null,
      goods: [],
      truckTemperature: "3",
      vehicleClean: true,
      decision: "acceptee",
      problem: null,
      correctiveAction: null,
      comment: null,
      cancelledAt: null,
      cancelReason: null,
    },
    lines: [{ label: `Produit ${i}`, category: "frais", temperature: "2.5", conform: true }],
    by: "Équipier fictif",
  }));

describe("dossier HACCP préparé par morceaux", () => {
  it.each([0, 1, 49, 50, 51, 100, 173])("mêmes lignes, même ordre : %i enregistrements", async (n) => {
    const d = { oils: huiles(n), receptionDetails: receptions(n) } as unknown as DossierRows;
    let pauses = 0;
    const souffler = async () => void pauses++;
    expect(await parMorceaux(d, "oils", oilBlocks, souffler)).toEqual(oilBlocks(d));
    expect(await parMorceaux(d, "receptionDetails", receptionBlocks, souffler)).toEqual(receptionBlocks(d));
    expect(pauses).toBe(2 * Math.max(1, Math.ceil(n / 50)));
  });

  it("une lettre étrangère placée très loin est encore trouvée, et les autres restaurants passent entre-temps", async () => {
    const doc = await PDFDocument.create();
    const police = await doc.embedFont(StandardFonts.Helvetica);
    const contenu = [Array.from({ length: 200_000 }, (_, i) => `ligne ${i}`), { note: "王" }];
    expect([...foreignLetters(contenu, new Set(police.getCharacterSet()))]).toEqual(["王"]);
    let tours = 0;
    const horloge = setInterval(() => tours++, 1);
    await pdfPen(doc, contenu, police, police);
    clearInterval(horloge);
    expect(tours).toBeGreaterThan(2);
  });
});
