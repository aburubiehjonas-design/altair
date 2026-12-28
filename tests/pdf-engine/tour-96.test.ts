/** Tour 96 : « Modifier le texte » d'une page rangée dans un bloc, et d'une page qui porte un tampon et un champ. Moteurs réels, document fictif. */
import { PDFDocument, PDFName, StandardFonts, degrees } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { renderPage } from "@/lib/pdf-engine/preview";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-96", userId: "u-96" };

async function source() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 500]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawRectangle({ x: 30, y: 380, width: 340, height: 60, opacity: 0.2 });
  page.drawText("Loyer mensuel 4210 euros", { x: 40, y: 400, size: 14, font });
  page.drawText("Garantie 900 euros", { x: 40, y: 300, size: 14, font });
  return doc;
}

/** La même page, posée comme un bloc dans deux pages d'un autre document (une fois droite, une fois réduite et tournée). */
async function block() {
  const doc = await PDFDocument.create();
  const [form] = await doc.embedPdf(await (await source()).save());
  doc.addPage([400, 500]).drawPage(form!);
  doc.addPage([400, 500]).drawPage(form!, { x: 380, y: 480, xScale: 0.8, yScale: 0.8, rotate: degrees(180) });
  return doc.save({ useObjectStreams: false });
}

async function edit(bytes: Uint8Array, old: string, text: string) {
  const { lines } = await renderPage({ name: "a.pdf", bytes }, 1);
  expect(lines.map((x) => x.text)).toContain(old);
  const l = lines.find((x) => x.text === old)!;
  const modifs = [
    {
      t: "remplacer",
      p: 1,
      x: l.x,
      y: l.y,
      w: l.w,
      h: l.h,
      o: l.text,
      v: text,
      f: l.font,
      s: l.size,
      k: l.color,
      a: "g",
    },
  ];
  const r = await runPdfTool(owner, "modifier", [{ name: "a.pdf", bytes }], { modifs: JSON.stringify(modifs) });
  return { r, out: new Uint8Array((await readResult(owner, r.token!, 0))!.data) };
}

describe("« Modifier le texte » hors du contenu de la page", () => {
  it("page rangée dans un bloc : l'ancien texte est retiré, l'autre page qui s'en sert ne change pas", async () => {
    const { r, out } = await edit(await block(), "Loyer mensuel 4210 euros", "Loyer mensuel 3900 euros");
    expect(r.notes.join(" ")).toContain("a quitté le fichier");
    expect(r.notes.join(" ")).not.toContain("recouvre");
    const [one, two] = [1, 2].map((n) => renderPage({ name: "b.pdf", bytes: out }, n));
    expect((await one!).lines.map((l) => l.text).sort()).toEqual(["Garantie 900 euros", "Loyer mensuel 3900 euros"]);
    const doc = await PDFDocument.load(out);
    expect(doc.getPage(1).node.Resources()!.lookup(PDFName.of("XObject"))).toBeTruthy();
    expect((await two!).lines.length + Number(!!(await two!).sideways)).toBeGreaterThan(0);
  });
  it("le texte d'un champ ou d'un tampon n'est plus proposé à la correction", async () => {
    const doc = await source();
    const page = doc.getPage(0);
    const field = doc.getForm().createTextField("nom");
    field.setText("Camille Exemple");
    field.addToPage(page, { x: 40, y: 200, width: 200, height: 20 });
    const c = doc.context;
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const look = c.stream("BT /F1 12 Tf 4 6 Td (Tampon PAYE) Tj ET", {
      Type: "XObject",
      Subtype: "Form",
      BBox: [0, 0, 120, 20],
      Resources: { Font: { F1: font.ref } },
    });
    page.node.addAnnot(
      c.register(
        c.obj({ Type: "Annot", Subtype: "Stamp", Rect: [40, 100, 160, 120], F: 4, AP: { N: c.register(look) } }),
      ),
    );
    const r = await renderPage({ name: "a.pdf", bytes: await doc.save() }, 1);
    expect(r.lines.map((l) => l.text)).toEqual(["Loyer mensuel 4210 euros", "Garantie 900 euros"]);
    expect(r.noted).toBe(true);
    expect(r.fields).toHaveLength(1);
  });
});
