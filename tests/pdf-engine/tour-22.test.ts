/** Tour 22 : « Caviarder », nom écrit dans l'autre sens et lettres d'autres langues. */
import { PDFDocument, StandardFonts } from "pdf-lib";
import { expect, it } from "vitest";
import { redactionHits } from "@/lib/pdf-engine/redact";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-a", userId: "u1" };
async function page(text: string) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([595, 842]).drawText(text, { x: 60, y: 780, size: 12, font });
  return { name: "a.pdf", bytes: await doc.save() };
}

it("nom écrit dans l'autre sens : rien n'est produit, et la personne sait où il est écrit autrement", async () => {
  const r = await runPdfTool(owner, "caviarder", [await page("DUPONTEL Jean, serveur")], { termes: "Jean Dupontel" });
  expect(r.files).toHaveLength(0);
  expect(r.notes.join(" ")).toMatch(/Écrit autrement dans le document : .*« Dupontel » \(page 1\)/);
});

it("« Strauß » se tape « Strauss »", async () => {
  const r = await runPdfTool(owner, "caviarder", [await page("Herr Strauß, 3 rue Haute")], { termes: "Strauss" });
  expect(r.files[0]!.checks.map((c) => c.detail)).toContain("1 mot masqué");
});

it.each([
  ["Łukasz", "Lukasz"],
  ["Søren", "soren"],
  ["Đorđe", "Dorde"],
  ["STRAUẞ", "strauß"],
])("%s est reconnu avec « %s »", (text, term) => expect(redactionHits([{ text }], [term])).toEqual([0]));
