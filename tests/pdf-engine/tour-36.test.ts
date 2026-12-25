/** Tour 36 : nom manuscrit mal lu dans « Caviarder » ; photo HEIC d'iPhone (fictive) convertie par le serveur dans « Images vers PDF », la lecture OCR et l'éditeur. */
import { readFileSync } from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { previewPhoto } from "@/lib/pdf-engine/preview";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-tour36", userId: "u-tour36" };
/** Bon de livraison fictif de 800 × 1100, rangé couché avec une consigne d'orientation, comme sur un iPhone. */
const HEIC = {
  name: "IMG_0001.HEIC",
  bytes: new Uint8Array(readFileSync("tests/fixtures/heic/bon-fictif-couche.heic")),
};
async function run(tool: string, inputs: { name: string; bytes: Uint8Array }[], options: Record<string, string> = {}) {
  const r = await runPdfTool(owner, tool, inputs, options);
  expect(r.verdict, JSON.stringify([r.rejected, r.files])).not.toBe("echec");
  return (await readResult(owner, r.token!, 0))!.data;
}

describe("Photo HEIC d'un iPhone", () => {
  it("« Images vers PDF » : la page est debout, sans le nom de l'appareil", async () => {
    const pdf = await run("images-vers-pdf", [HEIC], { page: "image" });
    const { width, height } = (await PDFDocument.load(pdf)).getPage(0).getSize();
    expect(width / height).toBeCloseTo(800 / 1100, 2);
    expect(Buffer.from(pdf).includes("Fabricant Fictif")).toBe(false);
  });

  it("lecture OCR : le texte est lu à l'endroit", async () => {
    const text = Buffer.from(await run("ocr-texte", [HEIC], { lang: "fra" })).toString("utf8");
    for (const t of ["BON DE LIVRAISON", "Tomates 12 kg", "148,50"]) expect(text).toContain(t);
  });

  it("éditeur : montrée avant d'être posée, puis enregistrée dans la page", async () => {
    const seen = await previewPhoto(HEIC);
    expect([seen.w, seen.h]).toEqual([800, 1100]);
    expect(seen.image).toMatch(/^data:image\/jpeg;base64,\/9j\//);
    const d = await PDFDocument.create();
    d.addPage([595, 842]).drawText("Contrat fictif", {
      x: 60,
      y: 780,
      font: await d.embedFont(StandardFonts.Helvetica),
    });
    const modifs = JSON.stringify([{ t: "image", p: 1, i: 0, x: 0.2, y: 0.2, w: 0.4, h: 0.4 }]);
    const pdf = await run("modifier", [{ name: "a.pdf", bytes: await d.save() }, HEIC], { modifs });
    const photo = await run("extraire-images", [{ name: "b.pdf", bytes: pdf }]);
    expect(photo.length).toBeGreaterThan(10_000);
  });

  it("fichier HEIC coupé : refusé avec une phrase claire", async () => {
    const cut = { name: "coupe.heic", bytes: HEIC.bytes.slice(0, 900) };
    await expect(runPdfTool(owner, "images-vers-pdf", [cut], {})).rejects.toThrow("photo HEIC illisible");
  });
});

/** Bon fictif, quatre fois « Dupont » dans une écriture qui imite la main ; le dernier se lit « Dupent ». */
const NAMES = [
  [0.404, 0.1648, 0.5274, 0.199],
  [0.4018, 0.2788, 0.5252, 0.313],
  [0.2742, 0.5068, 0.3976, 0.541],
  [0.3316, 0.6209, 0.455, 0.6551],
] as const;

it("« Caviarder » : un nom manuscrit lu à une lettre près est noirci lui aussi, et c'est dit", async () => {
  const d = await PDFDocument.create();
  const page = d.addPage([595.2, 841.92]);
  page.drawImage(await d.embedPng(readFileSync("tests/fixtures/caviarder/bon-fictif-manuscrit.png")), {
    x: 0,
    y: 0,
    width: 595.2,
    height: 841.92,
  });
  const r = await runPdfTool(owner, "caviarder", [{ name: "bon.pdf", bytes: await d.save() }], { termes: "Dupont" });
  const pdf = (await readResult(owner, r.token!, 0))!.data;
  const shown = await loadImage(Buffer.from(await run("pdf-vers-image", [{ name: "c.pdf", bytes: pdf }])));
  const g = createCanvas(shown.width, shown.height).getContext("2d");
  g.drawImage(shown, 0, 0);
  for (const [x0, y0, x1, y1] of NAMES) {
    const [w, h] = [Math.floor((x1 - x0) * shown.width), Math.floor((y1 - y0) * shown.height)];
    const { data } = g.getImageData(Math.round(x0 * shown.width), Math.round(y0 * shown.height), w, h);
    let dark = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i]! < 60) dark++;
    expect(dark / (w * h), `nom en ${x0}, ${y0}`).toBeGreaterThan(0.8);
  }
  expect(r.files[0]!.checks.map((c) => c.label)).toContain("Écriture peu lisible, masquée par prudence");
});
