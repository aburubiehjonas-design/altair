/** Tour 121 : une copie de facture électronique (Factur-X) ou de PDF d'archivage le reste, ou le dit. Documents fictifs. */
import { PDFArray, PDFDocument, PDFName, PDFString, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { renderPage } from "@/lib/pdf-engine/preview";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "o-tour-121", userId: "u" };

/** Marques d'une facture électronique : fiche d'archivage, profil de couleurs, données jointes. Deux pages. */
async function invoice(part = 3) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 2; i++) {
    const page = doc.addPage([400, 300]);
    page.drawText(`Facture fictive, feuille ${i}`, { x: 40, y: 240, size: 14, font });
    page.drawText("Total TTC 120,00", { x: 40, y: 200, size: 14, font });
  }
  const { context, catalog } = doc;
  const profile = context.register(context.stream("profil fictif", { N: 3 }));
  const intent = context.obj({ Type: "OutputIntent", S: "GTS_PDFA1", DestOutputProfile: profile });
  intent.set(PDFName.of("OutputConditionIdentifier"), PDFString.of("sRGB"));
  catalog.set(PDFName.of("OutputIntents"), context.obj([intent]));
  const sheet = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><pdfaid:part>${part}</pdfaid:part></x:xmpmeta>`;
  catalog.set(PDFName.of("Metadata"), context.register(context.stream(sheet, { Type: "Metadata", Subtype: "XML" })));
  if (part === 3)
    await doc.attach(Buffer.from("<rsm:CrossIndustryInvoice/>"), "factur-x.xml", { mimeType: "text/xml" });
  // Écrit comme qpdf l'écrit : lettres minuscules dans les codes.
  const raw = Buffer.from(await doc.save({ useObjectStreams: false })).toString("latin1");
  return new Uint8Array(Buffer.from(raw.replaceAll("text#2Fxml", "text#2fxml"), "latin1"));
}
async function run(tool: string, bytes: Uint8Array, options = {}, copies = 1) {
  const r = await runPdfTool(
    owner,
    tool,
    Array.from({ length: copies }, () => ({ name: "facture.pdf", bytes })),
    options,
  );
  const data = Buffer.from((await readResult(owner, r.token!, 0))!.data);
  const label = (l: string) => r.files[0]!.checks.find((c) => c.label === l);
  return {
    data,
    raw: data.toString("latin1"),
    invoice: label("Facture électronique"),
    archive: label("Format d'archivage"),
  };
}

describe("facture électronique", () => {
  it.each([
    ["pivoter", {}],
    ["numeroter", {}],
    ["filigrane", {}],
    ["extraire", { pages: "1" }],
    ["reparer", {}],
  ])("« %s » : la copie reste conforme, sans alerte", async (tool, options) => {
    const r = await run(tool, await invoice(), options);
    expect(r.invoice).toBeUndefined();
    // La norme veut un retour à la ligne avant chaque fin de flux ; veraPDF le contrôle.
    expect(r.raw).not.toMatch(/[^\r\n]endstream/);
    const doc = await PDFDocument.load(r.data);
    expect(doc.catalog.lookup(PDFName.of("OutputIntents"), PDFArray).size()).toBe(1);
    expect(doc.catalog.has(PDFName.of("Metadata"))).toBe(true);
    expect(r.raw).toContain("text#2fxml");
    expect(r.raw).not.toContain("#232f");
    // Police ajoutée : rangée dans le fichier, comme la norme le demande.
    if (tool === "numeroter" || tool === "filigrane")
      expect(
        doc.context.enumerateIndirectObjects().some(([, o]) => /\/FontFile2/.test(o.toString().slice(0, 2000))),
      ).toBe(true);
  });

  it("« Modifier » un montant : les données jointes gardent l'ancien, c'est dit", async () => {
    const bytes = await invoice();
    const { lines } = await renderPage({ name: "facture.pdf", bytes }, 1);
    const l = lines.find((x) => x.text.includes("120,00"))!;
    const edit = {
      t: "remplacer",
      p: 1,
      x: l.x,
      y: l.y,
      w: l.w,
      h: l.h,
      o: l.text,
      v: "Total TTC 150,00",
      f: l.font,
      s: l.size,
      k: l.color,
      a: "g",
    };
    const r = await run("modifier", bytes, { modifs: JSON.stringify([edit]) });
    expect(r.invoice).toMatchObject({ status: "attention" });
    expect(r.invoice!.detail).toContain("gardent les anciens montants");
  });

  it.each([
    ["metadonnees", 1],
    ["fusionner", 2],
    ["diviser", 1],
  ])("« %s » : ce n'est plus une facture électronique, c'est dit", async (tool, copies) => {
    expect((await run(tool, await invoice(), {}, copies)).invoice?.detail).toContain("Gardez l'original");
  });

  it("PDF d'archivage de la première norme : objets jamais regroupés", async () => {
    const r = await run("pivoter", await invoice(1));
    expect(r.archive).toBeUndefined();
    expect(r.raw).not.toContain("/ObjStm");
  });
});

it("police et dessin aux noms accentués : la page numérotée garde tout", async () => {
  // Même nom des deux côtés, écrit en codes minuscules ; la page n'est pas compressée.
  const plain = await PDFDocument.create();
  const p = plain.addPage([400, 300]);
  const f = await plain.embedFont(StandardFonts.Helvetica);
  await plain.flush();
  p.node.set(PDFName.of("Resources"), plain.context.obj({ Font: { NOMPOLICE: f.ref } }));
  p.node.set(
    PDFName.of("Contents"),
    plain.context.register(plain.context.stream("BT /NOMPOLICE 18 Tf 40 200 Td (Total du mois 123,45) Tj ET")),
  );
  const named = Buffer.from(await plain.save({ useObjectStreams: false }))
    .toString("latin1")
    .replaceAll("NOMPOLICE", "Po#c3#a9");
  const r = await run("numeroter", new Uint8Array(Buffer.from(named, "latin1")));
  const text = await run("pdf-vers-texte", new Uint8Array(r.data));
  expect(text.data.toString("utf8")).toContain("Total du mois 123,45");
});
