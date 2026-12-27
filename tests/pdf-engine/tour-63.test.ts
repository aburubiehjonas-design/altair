/** Tours 63 à 65 : images rangées dans un dessin de la page, factures électroniques, TIFF à fond transparent. */
import { createCanvas } from "@napi-rs/canvas";
import { unzipSync } from "fflate";
import { AFRelationship, PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-t63", userId: "u1" };
const run = (tool: string, bytes: Uint8Array, name = "a.pdf") => runPdfTool(owner, tool, [{ name, bytes }], {});

describe("Extraire les images", () => {
  it("image rangée dans un dessin de la page : trouvée, et comptée dans « Analyser »", async () => {
    const canvas = createCanvas(40, 30);
    canvas.getContext("2d").fillRect(5, 5, 20, 10);
    const inner = await PDFDocument.create();
    inner.addPage([200, 200]).drawImage(await inner.embedPng(await canvas.encode("png")), { x: 20, y: 20 });
    const doc = await PDFDocument.create();
    const [form] = await doc.embedPdf(await inner.save());
    doc.addPage([595, 842]).drawPage(form!, { x: 100, y: 300 });
    const bytes = await doc.save();
    const r = await run("extraire-images", bytes);
    expect(r.files, r.notes.join(" ")).toHaveLength(1);
    const zip = unzipSync(new Uint8Array((await readResult(owner, r.token!, 0))!.data));
    expect(Object.keys(zip)).toHaveLength(1);
    const a = await run("analyser", bytes);
    expect((a.data as { info: { imagesCount: number } }).info.imagesCount).toBe(1);
  });
});

describe("Vérifier une facture", () => {
  const xml = (ttc: string) =>
    `<?xml version="1.0"?><rsm:CrossIndustryInvoice><ram:ApplicableHeaderTradeSettlement><ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode><ram:SpecifiedTradeSettlementHeaderMonetarySummation><ram:TaxBasisTotalAmount>100.00</ram:TaxBasisTotalAmount><ram:TaxTotalAmount currencyID="EUR">5.50</ram:TaxTotalAmount><ram:GrandTotalAmount>${ttc}</ram:GrandTotalAmount></ram:SpecifiedTradeSettlementHeaderMonetarySummation></ram:ApplicableHeaderTradeSettlement></rsm:CrossIndustryInvoice>`;
  const invoice = async (ttc: string) => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    // Des étiquettes que la lecture de la page seule ne comprend pas.
    doc.addPage([595, 842]).drawText("Montants : 100,00 / 5,50 / 105,50 EUR", { x: 50, y: 700, size: 11, font });
    await doc.attach(new TextEncoder().encode(xml(ttc)), "factur-x.xml", {
      mimeType: "text/xml",
      afRelationship: AFRelationship.Data,
    });
    const r = await run("verifier-facture", await doc.save());
    return { notes: r.notes.join(" "), report: (r.data as { report: { verdict: string; totals: object } }).report };
  };

  it("facture électronique : montants exacts, comparés à la page", async () => {
    const good = await invoice("105.50");
    expect(good.report).toMatchObject({ verdict: "ok", totals: { ht: "100.00", tva: "5.50", ttc: "105.50" } });
    expect(good.notes).toContain("Facture électronique");
    expect((await invoice("150.50")).report.verdict).toBe("incoherent");
  });
});

describe("Images en PDF", () => {
  it("TIFF en couleurs avec une quatrième couche sans explication : fond blanc, pas noir", async () => {
    // 2 × 1 point : un rouge visible, un point transparent.
    const tags = [
      [256, 3, 1, 2],
      [257, 3, 1, 1],
      [258, 3, 4, 134],
      [259, 3, 1, 1],
      [262, 3, 1, 2],
      [273, 4, 1, 142],
      [277, 3, 1, 4],
      [278, 3, 1, 1],
      [279, 4, 1, 8],
    ];
    const b = Buffer.alloc(150);
    b.write("II*\0", "latin1");
    b.writeUInt32LE(8, 4);
    b.writeUInt16LE(tags.length, 8);
    tags.forEach(([tag, type, n, v], i) => {
      b.writeUInt16LE(tag!, 10 + i * 12);
      b.writeUInt16LE(type!, 12 + i * 12);
      b.writeUInt32LE(n!, 14 + i * 12);
      b.writeUInt32LE(v!, 18 + i * 12);
    });
    for (let k = 0; k < 4; k++) b.writeUInt16LE(8, 134 + k * 2);
    b.set([255, 0, 0, 255, 0, 0, 0, 0], 142);
    const r = await run("images-vers-pdf", new Uint8Array(b), "logo.tif");
    const pdf = new Uint8Array((await readResult(owner, r.token!, 0))!.data);
    const png = await run("pdf-vers-image", pdf);
    const { loadImage } = await import("@napi-rs/canvas");
    const file = Buffer.from((await readResult(owner, png.token!, 0))!.data);
    const image = await loadImage(file);
    const ctx = createCanvas(image.width, image.height).getContext("2d");
    ctx.drawImage(image, 0, 0);
    const px = ctx.getImageData(0, 0, image.width, image.height).data;
    let dark = 0;
    for (let i = 0; i < px.length; i += 4) if (px[i]! < 60 && px[i + 1]! < 60 && px[i + 2]! < 60) dark++;
    expect(dark).toBe(0);
  });
});
