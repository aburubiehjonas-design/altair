/** Tour 97 : « Modifier le texte » d'un PDF fait sur un Mac, dont la police ne dit pas ses lettres autrement. Moteurs réels, document fictif. */
import { PDFDocument, PDFName } from "pdf-lib";
import { expect, it } from "vitest";
import { renderPage } from "@/lib/pdf-engine/preview";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-97", userId: "u-97" };

it("la ligne garde sa police, accents compris", async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 200]);
  const c = doc.context;
  const F1 = { Type: "Font", Subtype: "Type1", BaseFont: "Times-Roman", Encoding: "MacRomanEncoding" };
  page.node.set(PDFName.of("Resources"), c.obj({ Font: { F1 } }));
  page.node.set(PDFName.of("Contents"), c.register(c.stream("BT /F1 14 Tf 40 100 Td (Th\\216 vert 4 euros) Tj ET")));
  const bytes = await doc.save();
  const l = (await renderPage({ name: "a.pdf", bytes }, 1)).lines[0]!;
  expect(l.text).toBe("Thé vert 4 euros");
  const { x, y, w, h } = l;
  const modifs = [
    { t: "remplacer", p: 1, x, y, w, h, o: l.text, v: "Café glacé 5 euros", f: l.font, s: l.size, k: l.color, a: "g" },
  ];
  const r = await runPdfTool(owner, "modifier", [{ name: "a.pdf", bytes }], { modifs: JSON.stringify(modifs) });
  expect(r.notes.join(" ")).not.toContain("police proche");
  const out = new Uint8Array((await readResult(owner, r.token!, 0))!.data);
  const [after] = (await renderPage({ name: "b.pdf", bytes: out }, 1)).lines;
  expect(after).toMatchObject({ text: "Café glacé 5 euros", font: "Times-Roman" });
  expect(after!.y).toBeCloseTo(y, 2);
});
