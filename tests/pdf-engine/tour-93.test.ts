/** Tour 93 : une ligne corrigée quitte aussi le texte lu par les lecteurs d'écran, et l'ancien contenu quitte le fichier. Moteurs réels, document fictif. */
import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFString, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { renderPage } from "@/lib/pdf-engine/preview";
import { runPdfTool } from "@/lib/pdf-engine/run";
import { readResult } from "@/lib/pdf-engine/results";
import { streamBytes } from "@/lib/pdf-engine/stream-bytes";

const owner = { organizationId: "org-93", userId: "u-93" };
const N = PDFName.of;

/** Deux lignes balisées, chacune avec son texte à lire ; la première l'écrit aussi dans la page. */
async function tagged() {
  const doc = await PDFDocument.create();
  const c = doc.context;
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.node.setFontDictionary(N("F1"), font.ref);
  page.node.set(
    N("Contents"),
    c.register(
      c.stream(
        `/P <</MCID 0>> BDC /Span <</ActualText (Loyer 4210 euros)>> BDC BT /F1 14 Tf 50 700 Td (Loyer 4210 euros) Tj ET EMC EMC\n/P <</MCID 1>> BDC BT /F1 14 Tf 50 600 Td (Garantie 900 euros) Tj ET EMC`,
      ),
    ),
  );
  page.node.set(N("StructParents"), c.obj(0));
  const tags = ["Loyer 4210 euros", "Garantie 900 euros"].map((t, i) =>
    c.register(c.obj({ S: "P", Pg: page.ref, K: i, ActualText: PDFString.of(t) })),
  );
  const part = c.obj({ S: "Sect", K: tags, T: PDFString.of("Bail"), Alt: PDFString.of("Loyer 4210 euros, garantie") });
  doc.catalog.set(N("StructTreeRoot"), c.register(c.obj({ Type: "StructTreeRoot", K: c.register(part) })));
  return doc.save({ useObjectStreams: false });
}

describe("« Modifier le texte » d'un document balisé", () => {
  it("l'ancien texte ne se retrouve nulle part ; les autres lignes gardent le leur", async () => {
    const bytes = await tagged();
    const { lines } = await renderPage({ name: "a.pdf", bytes }, 1);
    const l = lines.find((x) => x.text.startsWith("Loyer"))!;
    const edit = { t: "remplacer", p: 1, v: "Loyer 100 euros", o: l.text, f: l.font, s: l.size, k: l.color, a: "g" };
    const modifs = JSON.stringify([{ ...edit, x: l.x, y: l.y, w: l.w, h: l.h }]);
    const r = await runPdfTool(owner, "modifier", [{ name: "a.pdf", bytes }], { modifs });
    expect(r.notes.join(" ")).toContain("L'ancien texte des lignes réécrites a quitté le fichier.");
    const doc = await PDFDocument.load((await readResult(owner, r.token!, 0))!.data);
    const said: string[] = [];
    for (const [, o] of doc.context.enumerateIndirectObjects()) {
      if (o instanceof PDFRawStream && !o.dict.has(N("Length1")) && !o.dict.has(N("Subtype")))
        said.push(Buffer.from(streamBytes(o)).toString("latin1"));
      if (o instanceof PDFDict)
        for (const [, v] of o.entries())
          if (v instanceof PDFString || v instanceof PDFHexString) said.push(v.decodeText());
    }
    const all = said.join("\n");
    expect(all).not.toContain("4210");
    expect(all).toContain("Garantie 900 euros");
    expect(all).toContain("Bail");
  });
});
