import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, PDFName, PDFRawStream, PDFDict, StandardFonts, decodePDFRawStream } from "pdf-lib";
import { extractText, getDocumentProxy } from "../aides/texte-pdf";
import { describe, expect, it } from "vitest";
import { emergencyPdf } from "@/lib/administratif/emergency-pdf";
import { salesPosterPdf } from "@/lib/administratif/sales-pdf";
import { renderPosters } from "@/lib/compliance/posting-pdf";
import { renderPdf } from "@/lib/documents/pdf";
import { pdfPen } from "@/lib/documents/pdf-scripts";
import { lettresIllisibles } from "@/lib/documents/pdf-text";
import { renderKitchenLabelsPdf } from "@/lib/haccp/label-pdf";
import { renderExportPdf } from "@/lib/purchasing/mercuriale-export";
import { renderOrderPdf } from "@/lib/purchasing/order-pdf";
import { renderPlanningPdf } from "@/lib/team/planning-pdf";

type Drawn = { numGlyphs: number; getGlyph(i: number): { path: { commands: unknown[] } } };

describe("autres écritures dans les PDF, avec les polices du serveur (C06-156)", () => {
  it("mesure un texte mélangé comme la somme de ses morceaux", async () => {
    const doc = await PDFDocument.create();
    const reg = await doc.embedFont(StandardFonts.Helvetica);
    const pen = await pdfPen(doc, ["Chef Иван"], reg, await doc.embedFont(StandardFonts.HelveticaBold));
    expect(pen.knows("И")).toBe(true);
    expect(pen.width("Chef Иван", reg, 10)).toBeGreaterThan(pen.width("Chef ", reg, 10) + 10);
  });

  it("l'écran des étiquettes ne prévient que pour ce que ces polices n'écrivent pas (tour 77)", async () => {
    const connus = ["饺子（猪肉）、", "すし", "カレー", "김치", "Привет", "مريم", "שלום", "Μουσακάς", "ข้าวผัด"];
    const inconnus = ["রহিম", "முருகன்", "राम"];
    const doc = await PDFDocument.create();
    const reg = await doc.embedFont(StandardFonts.Helvetica);
    const pen = await pdfPen(doc, [...connus, ...inconnus], reg, await doc.embedFont(StandardFonts.HelveticaBold));
    const lettres = (t: string) => [...t].filter((c) => /\p{L}|[（）、]/u.test(c) && c.codePointAt(0)! > 0xff);
    for (const t of connus) {
      expect(lettresIllisibles(t)).toBe("");
      expect(lettres(t).filter((c) => !pen.knows(c))).toEqual([]);
    }
    for (const t of inconnus) {
      expect(lettresIllisibles(t)).toBe(t);
      expect(lettres(t).filter((c) => pen.knows(c))).toEqual([]);
    }
  });

  it("écrit les noms dans les titres, les tableaux et le pied de page, chaque lettre bien dessinée", async () => {
    const chinois = "食品安全管理体系要求餐厅对所有冷藏设备进行每日两次温度记录并保存至少五年以备检查";
    const coreen = "김민준 박서연 고추장";
    const pdf = await renderPdf(
      [
        { kind: "title", text: "Registre 安全登记" },
        { kind: "para", text: "Prénom : محمد et Иван, 王小明" },
        { kind: "para", text: chinois },
        { kind: "para", text: `Chef ${coreen} et สมชาย` },
        { kind: "para", text: "ผู้จัดการ ที่ร้าน" },
        { kind: "table", columns: [{ label: "Produit", width: 1 }], rows: [["酱油 500 ml"]] },
      ],
      { title: "Essai", author: "ALTAIR", footer: "餐厅 Démo" },
    );
    const { text } = await extractText(await getDocumentProxy(new Uint8Array(pdf)), { mergePages: true });
    for (const t of ["安全登记", "Иван", "王小明", "สมชาย", coreen, chinois, "酱油", "餐厅"]) expect(text).toContain(t);
    expect(text).not.toContain("?");

    // Le texte se copiait déjà bien alors qu'une lettre sur deux s'affichait vide : le dessin de chacune est vérifié.
    const doc = await PDFDocument.load(pdf);
    let fonts = 0,
      glyphs = 0;
    for (const [, o] of doc.context.enumerateIndirectObjects()) {
      const ref = o instanceof PDFDict ? o.get(PDFName.of("FontFile2")) : undefined;
      const file = ref && doc.context.lookup(ref);
      if (!(file instanceof PDFRawStream)) continue;
      fonts++;
      const font = fontkit.create(decodePDFRawStream(file).decode()) as unknown as Drawn;
      glyphs += font.numGlyphs;
      for (let i = 1; i < font.numGlyphs; i++) expect(font.getGlyph(i).path.commands.length).toBeGreaterThan(0);
    }
    expect(fonts).toBeGreaterThanOrEqual(4);
    expect(glyphs).toBeGreaterThan(60);
  });

  it("les tons thaïs sont dessinés, une écriture d'Inde reste « ? » sans arrêter le document (C06-165)", async () => {
    const doc = await PDFDocument.create();
    const reg = await doc.embedFont(StandardFonts.Helvetica);
    const pen = await pdfPen(doc, ["ที่ 김 किशोर"], reg, await doc.embedFont(StandardFonts.HelveticaBold));
    expect([..."ที่김"].every((c) => pen.knows(c))).toBe(true);
    expect(pen.knows("क")).toBe(false);
    const pdf = await renderPdf([{ kind: "para", text: "Nom : किशोर" }], { title: "Essai", author: "ALTAIR" });
    const { text } = await extractText(await getDocumentProxy(new Uint8Array(pdf)), { mergePages: true });
    expect(text).toMatch(/Nom : \?+/);
  });

  it.each(["62x29", "62x100", "102x152"])(
    "étiquette de cuisine %s : produit et auteur lisibles (C01-264)",
    async (f) => {
      const label = (productLabel: string, printedBy: string) => ({
        kind: "production",
        productLabel,
        lotNumber: "L261225-02",
        supplierLot: null,
        producedAt: "25/12/2026 14:05",
        dlc: "2026-12-28",
        service: null,
        quantity: null,
        allergens: ["soja"],
        allergenTraces: [],
        ingredients: [],
        storageNote: null,
        establishment: "Brasserie",
        printedBy,
        copies: 1,
        qrUrl: null,
      });
      const pdf = await renderKitchenLabelsPdf([label("红烧肉", "王小明"), label("Борщ украинский", "محمد")], f);
      const { text } = await extractText(await getDocumentProxy(new Uint8Array(pdf)), { mergePages: true });
      for (const t of ["红烧肉", "王小明", "Борщ", "украинский"]) expect(text).toContain(t);
      expect(text).not.toContain("?");
    },
  );

  const n = "王小明 Иван";
  const party = { name: n, lines: [n] };
  it.each<[string, () => Promise<Uint8Array>]>([
    [
      "bon de commande",
      () =>
        renderOrderPdf({
          number: "C-1",
          orderedOn: "01/12/2026",
          deliveryOn: "02/12/2026",
          supplier: party,
          delivery: party,
          billing: party,
          customerRef: null,
          lines: [
            {
              name: n,
              ref: null,
              quantity: "1",
              packaging: null,
              billedQuantity: "1",
              billedUnit: "kg",
              unitPriceHt: "1.0000",
              lineHt: "1.0000",
            },
          ],
          linesHt: "1.0000",
          deliveryFeeHt: null,
          totalHt: "1.0000",
          comment: n,
          issuer: n,
        }),
    ],
    [
      "planning",
      () =>
        renderPlanningPdf({
          establishment: "Démo",
          title: "Semaine 49",
          dayLabels: Array(7).fill("lun. 1"),
          teams: [{ name: "Salle", color: "#112233", rows: [{ name: n, hours: "35 h", cells: Array(7).fill([]) }] }],
          dayNotes: Array(7).fill(""),
          status: "Publié",
          generatedAt: "01/12/2026",
        } as Parameters<typeof renderPlanningPdf>[0]),
    ],
    [
      "affichage",
      () =>
        renderPosters([{ title: "Référents", lines: [n], establishment: "Démo", updatedOn: "2026-12-01" }], "A4", "x"),
    ],
    [
      "mercuriale",
      () =>
        renderExportPdf({
          title: "Prix",
          subtitle: "Démo",
          fileBase: "x",
          head: ["Produit", "Prix"],
          rows: [[n, null]],
          money: ["Prix"],
          widths: [3, 1],
        }),
    ],
    [
      "numéros d'urgence",
      () =>
        emergencyPdf(
          {
            establishment: "Démo",
            address: null,
            missing: ["Rue"],
            contacts: [{ name: n, trade: "gaz", phone: "01 99 00 45 10", note: null }],
          },
          "2026-12-01",
        ),
    ],
    [
      "étapes de vente",
      () =>
        salesPosterPdf({
          establishment: n,
          steps: [],
          version: 1,
          updatedOn: null,
        }),
    ],
  ])("%s : le nom est écrit, pas remplacé par des « ? »", async (_n, make) => {
    const { text } = await extractText(await getDocumentProxy(new Uint8Array(await make())), { mergePages: true });
    expect(text).toContain("王小明");
    expect(text).toContain("Иван");
  });
});
