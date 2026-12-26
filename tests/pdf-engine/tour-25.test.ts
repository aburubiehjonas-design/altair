/** Tours 25 et 27 : photo prise avec une ombre, ligne trop floue pour être lue, comparaison de deux scans, dos vierges d'un scan recto verso. */
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { PDFDocument } from "pdf-lib";
import { expect, it, vi } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

// Plusieurs lectures OCR de suite : 20 à 30 s sur une machine de CI chargée, la limite commune (30 s) tombait au hasard.
vi.setConfig({ testTimeout: 90_000 });

const owner = { organizationId: "org-a", userId: "u1" };
const [W, H] = [1240, 1754];
const CONTRACT = [
  "CONTRAT DE LOCATION DE MATÉRIEL",
  "Monsieur Bernard Lefebvre, demeurant 5 avenue du Modèle à Lyon,",
  "loue un four mixte dix niveaux pour une durée de douze mois.",
  "Le loyer mensuel est fixé à 245,00 euros.",
  "Le matériel est rendu propre et en bon état de marche.",
  "Courriel : bernard.lefebvre@exemple.fr",
];

/** Page écrite ; `shade` : part de lumière qui reste dans le coin en haut à gauche. */
function sheet(lines: string[], shade = 1) {
  const c = createCanvas(W, H);
  const g = c.getContext("2d");
  g.fillStyle = "#f4f4f4";
  g.fillRect(0, 0, W, H);
  g.fillStyle = "#222";
  g.font = "26px Helvetica, Arial, sans-serif";
  lines.forEach((l, i) => g.fillText(l, 130, 200 + i * 60));
  if (shade < 1) {
    const light = g.createLinearGradient(0, 0, W, H);
    light.addColorStop(0, `rgba(0,0,0,${1 - shade})`);
    light.addColorStop(0.8, "rgba(0,0,0,0)");
    g.fillStyle = light;
    g.fillRect(0, 0, W, H);
  }
  return c;
}

async function scan(name: string, sheets: ReturnType<typeof sheet>[]) {
  const doc = await PDFDocument.create();
  for (const s of sheets) {
    const image = await doc.embedPng(await s.encode("png"));
    doc.addPage([595, 842]).drawImage(image, { x: 0, y: 0, width: 595, height: 842 });
  }
  return { name, bytes: await doc.save() };
}

const read = async (f: { name: string; bytes: Uint8Array }) =>
  ((await runPdfTool(owner, "ocr-texte", [f], {})).data as { text: string }).text;

it("photo avec une ombre : tout le texte est lu", async () => {
  const text = await read(await scan("photo.pdf", [sheet(CONTRACT, 0.35)]));
  for (const t of ["CONTRAT DE LOCATION", "Bernard Lefebvre", "245,00", "bon état"]) expect(text).toContain(t);
});

it("photo avec une ombre : « Caviarder » noircit aussi le nom dans la zone sombre", async () => {
  const r = await runPdfTool(owner, "caviarder", [await scan("photo.pdf", [sheet(CONTRACT, 0.35)])], {
    termes: "Bernard;Lefebvre",
  });
  const out = (await readResult(owner, r.token!, 0))!.data;
  const text = await read({ name: "relu.pdf", bytes: new Uint8Array(out) });
  expect(text).toContain("LOCATION");
  expect(text).not.toMatch(/bernard|lefebvre/i);
});

it("deux scans comparés : seul le loyer changé ressort", async () => {
  const other = CONTRACT.map((l) => l.replace("245,00", "254,00"));
  const files = [await scan("a.pdf", [sheet(CONTRACT)]), await scan("b.pdf", [sheet(other)])];
  const r = await runPdfTool(owner, "comparer", files, {});
  const { diff } = r.data as { diff: { op: string; text: string }[] };
  expect(diff.map((d) => [d.op, /\d{3},\d{2}/.exec(d.text)?.[0]])).toEqual([
    ["del", "245,00"],
    ["add", "254,00"],
  ]);
  expect(r.notes.join(" ")).toContain("OCR");
});

it("dos vierges retirés, page presque vide gardée", async () => {
  const edge = sheet([]);
  const g = edge.getContext("2d");
  g.fillStyle = "#222";
  g.fillRect(0, 0, 18, H);
  g.beginPath();
  g.arc(45, 600, 14, 0, 7);
  g.fill();
  const pencil = sheet([]);
  const p = pencil.getContext("2d");
  p.strokeStyle = "#999";
  p.lineWidth = 3;
  p.moveTo(800, 1500);
  p.lineTo(960, 1460);
  p.stroke();
  const file = await scan("recto-verso.pdf", [sheet(CONTRACT), sheet([]), sheet(["Annexe"]), edge, pencil]);
  const r = await runPdfTool(owner, "supprimer", [file], { blanches: "1" });
  expect(r.notes.join(" ")).toContain("pages 2 et 4");
  expect((await PDFDocument.load((await readResult(owner, r.token!, 0))!.data)).getPageCount()).toBe(3);
  const none = runPdfTool(owner, "supprimer", [await scan("a.pdf", [sheet(CONTRACT)])], { blanches: "1" });
  await expect(none).rejects.toThrow("Aucune page blanche trouvée");
});

it("ligne trop floue : l'endroit à regarder est donné, jamais sur une page nette", async () => {
  const blurred = sheet(CONTRACT);
  const g = blurred.getContext("2d");
  const line = createCanvas(W, 60);
  line.getContext("2d").drawImage(blurred, 0, 225, W, 60, 0, 0, W, 60);
  g.fillStyle = "#f4f4f4";
  g.fillRect(0, 225, W, 60);
  g.filter = "blur(6px)";
  g.drawImage(line, 0, 225);
  g.filter = "none";
  const notes = async (s: typeof blurred) =>
    (await runPdfTool(owner, "caviarder", [await scan("a.pdf", [s])], { termes: "Lefebvre" })).notes.join(" ");
  expect(await notes(blurred)).toContain("n'a pas su lire (floue ou manuscrite) : page 1 en haut");
  expect(await notes(sheet(CONTRACT))).not.toContain("pas su lire");
});

/** Ombre franche en haut de la page, qui ne laisse passer que `light` de la clarté. */
function shadowed(light: number) {
  const c = sheet(CONTRACT);
  const g = c.getContext("2d");
  const shade = g.createLinearGradient(0, 0, 0, H);
  shade.addColorStop(0, `rgba(0,0,0,${1 - light})`);
  shade.addColorStop(0.27, `rgba(0,0,0,${1 - light})`);
  shade.addColorStop(0.3, "rgba(0,0,0,0)");
  g.fillStyle = shade;
  g.fillRect(0, 0, W, H);
  return c;
}

/** Page éclaircie comme le ferait un curieux, puis relue. */
async function brightened(pdf: { name: string; bytes: Uint8Array }, light: number) {
  const png = await runPdfTool(owner, "pdf-vers-image", [pdf], { format: "png", dpi: "200" });
  const img = await loadImage(Buffer.from((await readResult(owner, png.token!, 0))!.data));
  const c = createCanvas(img.width, img.height);
  const g = c.getContext("2d");
  g.drawImage(img, 0, 0);
  const px = g.getImageData(0, 0, c.width, c.height);
  for (let i = 0; i < px.data.length; i += 4)
    for (let k = i; k < i + 3; k++) px.data[k] = Math.min(255, px.data[k]! / light);
  g.putImageData(px, 0, 0);
  return read({ name: "clair.png", bytes: new Uint8Array(await c.encode("png")) });
}

it.each([0.14, 0.05])("ombre presque noire (%d) : aucun nom ne revient en éclaircissant la copie", async (light) => {
  const file = await scan("ombre.pdf", [shadowed(light)]);
  // Sans caviardage, les noms reviennent bien : l'essai prouve quelque chose.
  expect(await brightened(file, light)).toMatch(/lefebvre/i);
  const r = await runPdfTool(owner, "caviarder", [file], { termes: "Bernard;Lefebvre" });
  const copy = { name: "copie.pdf", bytes: new Uint8Array((await readResult(owner, r.token!, 0))!.data) };
  expect(await brightened(copy, light)).not.toMatch(/bernard|lefebvre/i);
});
