/** Tour 99 : « Modifier le texte » quand la police annonce des lettres bien plus hautes que l'interligne (Cambria). Moteurs réels, document fictif. */
import { PDFDocument, PDFName } from "pdf-lib";
import { expect, it } from "vitest";
import { renderPage } from "@/lib/pdf-engine/preview";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-99", userId: "u-99" };

it("la ligne corrigée quitte le fichier, ses voisines restent", async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 200]);
  const c = doc.context;
  const F1 = {
    Type: "Font",
    Subtype: "TrueType",
    BaseFont: "Haute",
    Encoding: "WinAnsiEncoding",
    FirstChar: 32,
    Widths: Array.from({ length: 96 }, () => 500),
    FontDescriptor: { Type: "FontDescriptor", FontName: "Haute", Flags: 32, Ascent: 1850, Descent: -1480 },
  };
  page.node.set(PDFName.of("Resources"), c.obj({ Font: { F1 } }));
  const text = "BT /F1 11 Tf 11 TL 40 120 Td (Le loyer mensuel est) Tj T* (de 4210 euros) Tj T* (hors charges) Tj ET";
  page.node.set(PDFName.of("Contents"), c.register(c.stream(text)));
  const bytes = await doc.save();
  const l = (await renderPage({ name: "a.pdf", bytes }, 1)).lines.find((x) => x.text === "de 4210 euros")!;
  const { x, y, w, h } = l;
  const modifs = [
    { t: "remplacer", p: 1, x, y, w, h, o: l.text, v: "de 3900 euros", f: l.font, s: l.size, k: l.color, a: "g" },
  ];
  const r = await runPdfTool(owner, "modifier", [{ name: "a.pdf", bytes }], { modifs: JSON.stringify(modifs) });
  expect(r.notes.join(" ")).toContain("a quitté le fichier");
  const out = new Uint8Array((await readResult(owner, r.token!, 0))!.data);
  const after = (await renderPage({ name: "b.pdf", bytes: out }, 1)).lines.map((x) => x.text);
  expect(after.sort()).toEqual(["Le loyer mensuel est", "de 3900 euros", "hors charges"].sort());
});
