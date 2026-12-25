/** Tour 31 : « Assainir » rend toujours un fichier sans script ; un PDF recadré se convertit sans sa partie rognée. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { PDFArray, PDFDocument, PDFName, PDFOperator, PDFString, StandardFonts, type PDFObject } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-tour31", userId: "u-tour31" };
const N = (s: string) => PDFName.of(s);
async function run(tool: string, bytes: Uint8Array, options: Record<string, string> = {}) {
  const r = await runPdfTool(owner, tool, [{ name: "a.pdf", bytes }], options);
  expect(r.verdict, JSON.stringify(r.rejected)).not.toBe("echec");
  return { data: (await readResult(owner, r.token!, 0))!.data, notes: r.notes.join(" ") };
}
/** Tous les objets du fichier, en clair. */
function objects(pdf: Uint8Array): string {
  const dir = mkdtempSync(join(tmpdir(), "tour31-"));
  try {
    writeFileSync(join(dir, "a.pdf"), pdf);
    const args = ["--qdf", "--object-streams=disable", join(dir, "a.pdf"), "-"];
    return execFileSync("qpdf", args).toString("latin1");
  } finally {
    rmSync(dir, { recursive: true });
  }
}

describe("« Assainir » : scripts rangés ailleurs que dans un lien", () => {
  const script = (d: PDFDocument) => d.context.obj({ S: "JavaScript", JS: PDFString.of("app.alert(1)") });
  const annotate = (d: PDFDocument, a: PDFObject) => d.getPage(0).node.set(N("Annots"), d.context.obj([a]));
  const cases: [string, (d: PDFDocument) => void, string[]][] = [
    [
      "enchaîné après un lien ordinaire, qui reste",
      (d) => {
        const a = d.context.obj({ S: "URI", URI: PDFString.of("https://exemple.fr"), Next: [script(d)] });
        annotate(d, d.context.obj({ Type: "Annot", Subtype: "Link", Rect: [10, 10, 90, 30], A: a }));
      },
      ["https://exemple.fr"],
    ],
    [
      "dans un signet, qui reste",
      (d) => {
        const root = d.context.nextRef();
        const item = d.context.register(d.context.obj({ Title: PDFString.of("Chapitre"), Parent: root, A: script(d) }));
        d.context.assign(root, d.context.obj({ Type: "Outlines", First: item, Last: item, Count: 1 }));
        d.catalog.set(N("Outlines"), root);
      },
      ["Chapitre"],
    ],
    [
      "dans le calcul d'un champ, qui reste rempli",
      (d) => {
        const f = d.getForm().createTextField("total");
        f.setText("42");
        f.addToPage(d.getPage(0), { x: 50, y: 50, width: 80, height: 20 });
        f.acroField.dict.set(N("AA"), d.context.obj({ C: script(d) }));
      },
      ["/Widget", "/V "],
    ],
    [
      "dans un objet 3D",
      (d) => {
        const js = d.context.register(d.context.stream("host.runtime"));
        const model = d.context.register(d.context.stream("u3d", { Type: "3D", Subtype: "U3D", OnInstantiate: js }));
        annotate(d, d.context.obj({ Type: "Annot", Subtype: "3D", Rect: [10, 10, 90, 90], "3DD": model }));
      },
      [],
    ],
  ];
  it.each(cases)("%s", async (_name, build, kept) => {
    const d = await PDFDocument.create();
    d.addPage([595, 842]).drawText("Contrat fictif", { x: 50, y: 700 });
    build(d);
    const text = objects((await run("assainir", await d.save())).data);
    expect(text).not.toMatch(/\/JavaScript|\/JS\b|\/AA\b|OnInstantiate|host\.runtime/);
    for (const k of kept) expect(text).toContain(k);
  });

  it("calque masqué : dit qu'il reste dans le fichier", async () => {
    const d = await PDFDocument.create();
    const page = d.addPage();
    const layer = d.context.register(d.context.obj({ Type: "OCG", Name: PDFString.of("Marge") }));
    d.catalog.set(N("OCProperties"), d.context.obj({ OCGs: [layer], D: { OFF: [layer] } }));
    page.drawText("Texte visible", { x: 50, y: 700 });
    page.node.Resources()!.set(N("Properties"), d.context.obj({ MC0: layer }));
    page.pushOperators(PDFOperator.of("/OC /MC0 BDC" as never));
    page.drawText("Marge 42 %", { x: 50, y: 600 });
    page.pushOperators(PDFOperator.of("EMC" as never));
    expect(page.node.lookup(N("Contents"))).toBeInstanceOf(PDFArray);
    expect((await run("assainir", await d.save())).notes).toContain("un calque masqué reste dans le fichier");
  });
});

describe("PDF recadré", () => {
  it("se convertit, sans ce qui a été rogné", async () => {
    const d = await PDFDocument.create();
    const font = await d.embedFont(StandardFonts.Helvetica);
    const page = d.addPage([595, 842]);
    page.drawText("NOTE INTERNE, marge de 42 pour cent sur ce client", { x: 60, y: 815, size: 11, font });
    const rows = [
      ["Produit", "Quantité", "Total"],
      ["Tomates", "10", "23,50"],
      ["Beurre", "4", "42,00"],
    ];
    rows.forEach((r, y) => r.forEach((t, x) => page.drawText(t, { x: 90 + 150 * x, y: 650 - 20 * y, size: 11, font })));
    const cut = (await run("recadrer", await d.save(), { marge: "20" })).data;
    const all = { "pdf-vers-excel": {}, "pdf-vers-powerpoint": {}, "pdf-vers-word": { rendu: "identique" } };
    for (const [tool, options] of Object.entries(all)) {
      const parts = Object.values(unzipSync((await run(tool, cut, options)).data));
      const text = parts.map((b) => Buffer.from(b).toString()).join("");
      expect(text, tool).toContain("Tomates");
      expect(text, tool).not.toContain("INTERNE");
    }
  });
});
