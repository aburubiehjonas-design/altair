/** Tour 92 : « Extraire », « Supprimer », « Organiser » et « Diviser » ne laissent rien des pages retirées. Moteurs réels, document fictif. */
import { PDFDocument, PDFName, PDFString, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { runPdfTool } from "@/lib/pdf-engine/run";
import { readResult } from "@/lib/pdf-engine/results";

const owner = { organizationId: "org-92", userId: "u-92" };
const N = PDFName.of;

async function twoPages() {
  const doc = await PDFDocument.create();
  const c = doc.context;
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const cells = ["PUBLIC", "SECRET"].map((name) => {
    const page = doc.addPage();
    page.drawText(`Page ${name.toLowerCase()} du contrat`, { x: 50, y: 700, size: 14, font });
    const field = doc.getForm().createTextField(`champ${name}`);
    field.setText(`reponse${name}`);
    field.addToPage(page);
    return c.register(c.obj({ S: "P", Pg: page.ref, K: 0, ActualText: PDFString.of(`lu${name}`) }));
  });
  doc.catalog.set(N("StructTreeRoot"), c.register(c.obj({ Type: "StructTreeRoot", K: cells })));
  const [outline, mark] = [c.nextRef(), c.nextRef()];
  const dest = [doc.getPage(1).ref, "Fit"];
  c.assign(mark, c.obj({ Title: PDFString.of("chapitreSECRET"), Parent: outline, Dest: dest }));
  c.assign(outline, c.obj({ Type: "Outlines", First: mark, Last: mark, Count: 1 }));
  doc.catalog.set(N("Outlines"), outline);
  return doc.save({ useObjectStreams: false });
}

describe("pages retirées d'un document", () => {
  it.each([
    ["extraire", { pages: "1" }],
    ["supprimer", { pages: "2" }],
    ["organiser", { ordre: "1" }],
    ["diviser", { decoupe: "plages", plages: "1 ; 2" }],
    ["diviser", { taille: "1" }],
  ] as [string, Record<string, string>][])("« %s » %o n'en garde aucun texte caché", async (tool, options) => {
    const r = await runPdfTool(owner, tool, [{ name: "contrat.pdf", bytes: await twoPages() }], options);
    const doc = await PDFDocument.load((await readResult(owner, r.token!, 0))!.data);
    const said = [...doc.context.enumerateIndirectObjects()].map(([, o]) => o.toString()).join("\n");
    const spelled = said.replace(/<(FEFF[0-9A-F]*)>/gi, (_, h: string) =>
      Buffer.from(h, "hex").swap16().toString("utf16le"),
    );
    expect(spelled).toContain("champPUBLIC");
    expect(spelled).not.toContain("SECRET");
    expect(doc.getForm().getTextField("champPUBLIC").getText()).toBe("reponsePUBLIC");
  });
});
