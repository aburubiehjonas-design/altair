import { PDFDocument, rgb } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "o-tour-112", userId: "u" };
const modifs = JSON.stringify([
  { t: "forme", p: 1, x: 0.2, y: 0.2, w: 0.3, h: 0.1, c: "rouge", e: 1 },
  { t: "surligner", p: 1, x: 0.2, y: 0.5, w: 0.3, h: 0.03, c: "jaune" },
]);

/** Un cadre et un surlignage ajoutés à une page dont le contenu est donné tel quel. */
async function framed(content: string, covered = false) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  page.node.addContentStream(doc.context.register(doc.context.stream(content)));
  if (covered)
    doc
      .getForm()
      .createTextField("nom")
      .addToPage(page, { x: 60, y: 300, width: 400, height: 500, backgroundColor: rgb(1, 1, 1) });
  const r = await runPdfTool(owner, "modifier", [{ name: "a.pdf", bytes: await doc.save() }], { modifs });
  return r.files[0]!.checks.find((c) => c.label.startsWith("Ajouts") && c.status === "attention");
}

// Chantier 20, tour 112 : sur une page dont l'écriture est abîmée, un dessin ajouté ne s'affichait pas, sans un mot.
describe("dessin ajouté à une page", () => {
  it("page ordinaire : rien à signaler", async () => {
    expect(await framed("0 0 1 rg 50 50 100 100 re f")).toBeUndefined();
  });
  it("page abîmée : le résultat le dit", async () => {
    expect((await framed("q 1 0 0 1 0 0 cm 0 cm 5 cm 0 0 1 rg (coupé"))?.detail).toContain("écrite de façon abîmée");
  });
  it("ajout couvert par un champ : le conseil porte sur le champ, pas sur la page", async () => {
    expect((await framed("0 0 1 rg 50 50 9 9 re f", true))?.label).toBe("Ajouts visibles");
  });
});
