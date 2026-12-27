/** Tours 69 à 71 : ajouts de « Modifier » près d'un champ, « Comparer » sur un scan annoté. Moteurs réels, documents fictifs. */
import { createCanvas } from "@napi-rs/canvas";
import { PDFDocument } from "pdf-lib";
import { expect, it } from "vitest";
import { runPdfTool } from "@/lib/pdf-engine/run";
import { readResult } from "@/lib/pdf-engine/results";

const owner = { organizationId: "org-69", userId: "u-69" };
const modify = async (bytes: Uint8Array, modifs: object[]) => {
  const r = await runPdfTool(owner, "modifier", [{ name: "a.pdf", bytes }], { modifs: JSON.stringify(modifs) });
  return { r, bytes: r.files.length ? new Uint8Array((await readResult(owner, r.token!, 0))!.data) : null };
};
const seen = (r: Awaited<ReturnType<typeof runPdfTool>>, label: string) =>
  r.files[0]?.checks.find((c) => c.label === label);

async function form(text = "Ancienne réponse") {
  const d = await PDFDocument.create();
  const page = d.addPage([400, 400]);
  page.drawText("Fiche de renseignements du personnel", { x: 40, y: 360, size: 12 });
  const t = d.getForm().createTextField("nom");
  t.setText(text);
  t.addToPage(page, { x: 40, y: 200, width: 200, height: 24 });
  return d.save();
}

it("masque posé sur un champ : le champ est caché, pas dessiné par-dessus", async () => {
  const { r, bytes } = await modify(await form(), [{ t: "masquer", p: 1, x: 0.05, y: 0.4, w: 0.7, h: 0.15 }]);
  expect(r.rejected).toEqual([]);
  expect(seen(r, "Ajouts visibles")).toBeUndefined();
  const widget = (await PDFDocument.load(bytes!)).getForm().getTextField("nom").acroField.getWidgets()[0]!;
  expect(widget.dict.toString()).toMatch(/\/F (?:6|2)\b/);
});

it("masque sur la moitié d'un champ : dit clairement", async () => {
  const { r } = await modify(await form(), [{ t: "masquer", p: 1, x: 0.05, y: 0.4, w: 0.2, h: 0.15 }]);
  expect(seen(r, "Ajouts visibles")?.status).toBe("attention");
});

it("texte ajouté sur un autre texte : le document sort", async () => {
  const d = await PDFDocument.create();
  const page = d.addPage([400, 400]);
  page.drawText("Montant total de la commande du jour 128,40", { x: 40, y: 200, size: 12 });
  const { r } = await modify(await d.save(), [
    { t: "texte", p: 1, x: 0.1, y: 0.47, s: 12, c: "noir", v: "Annule et remplace 99,10" },
  ]);
  expect(r.rejected).toEqual([]);
  expect(r.files).toHaveLength(1);
});

it("« Comparer » : scan annoté dans une seule version, seul l'ajout ressort", async () => {
  const c = createCanvas(1240, 900);
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = "#000";
  g.font = "36px sans-serif";
  [
    "Bon de livraison numéro 5521",
    "Tomates grappe 12 caisses",
    "Farine de blé 25 sacs",
    "Livré le mardi matin",
  ].forEach((l, i) => g.fillText(l, 100, 160 + i * 90));
  const d = await PDFDocument.create();
  d.addPage([595, 432]).drawImage(await d.embedPng(c.toBuffer("image/png")), { x: 0, y: 0, width: 595, height: 432 });
  const scan = await d.save();
  const noted = await modify(scan, [{ t: "texte", p: 1, x: 0.4, y: 0.85, s: 14, c: "noir", v: "Total 481,37" }]);
  for (const files of [
    [scan, noted.bytes!],
    [noted.bytes!, scan],
  ]) {
    const r = await runPdfTool(
      owner,
      "comparer",
      files.map((bytes, i) => ({ name: `${i}.pdf`, bytes })),
      {},
    );
    const diff = (r.data as { diff: { op: string; text: string }[] }).diff;
    expect(diff.map((x) => x.text).join("|")).toContain("481,37");
    expect(diff.length).toBeLessThanOrEqual(2);
  }
});

it("longue réponse dans une petite zone : enregistrée en entier, et dite trop longue", async () => {
  const d = await PDFDocument.create();
  const page = d.addPage([400, 400]);
  page.drawText("Observations", { x: 40, y: 360, size: 12 });
  const t = d.getForm().createTextField("obs");
  t.enableMultiline();
  t.addToPage(page, { x: 40, y: 200, width: 120, height: 30 });
  const v = "Livraison en deux fois, la seconde partie jeudi. ".repeat(20).trim();
  const { r, bytes } = await modify(await d.save(), [{ t: "champ", p: 1, n: "obs", v }]);
  expect(r.rejected).toEqual([]);
  expect(seen(r, "Champs du formulaire")?.status).toBe("attention");
  expect((await PDFDocument.load(bytes!)).getForm().getTextField("obs").getText()).toBe(v);
});

it.each([
  ["filigrane", "Filigrane"],
  ["numeroter", "Numéros"],
])("« %s » : page abîmée qui avale l'ajout, dite au résultat", async (tool, label) => {
  const d = await PDFDocument.create();
  for (const end of ["", "\nBT (texte jamais fini"]) {
    const page = d.addPage([400, 400]);
    page.drawText("Contrat de location du matériel de cuisine", { x: 40, y: 200, size: 12 });
    if (end) page.node.addContentStream(d.context.register(d.context.stream(end)));
  }
  const r = await runPdfTool(owner, tool, [{ name: "a.pdf", bytes: await d.save() }], {});
  const check = seen(r, label);
  expect(check?.status).toBe("attention");
  expect(check?.detail).toContain("page 2,");
});
