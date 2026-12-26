/** Tour 28 : « Compresser » garde le sens de chaque page ; « Caviarder » lit une page surtout dans l'ombre. */
import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { PDFDocument, StandardFonts, degrees } from "pdf-lib";
import { expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-a", userId: "u1" };

/** Une page par sens d'écriture, la dernière tournée à l'affichage, avec une photo lourde à alléger. */
async function mixed(turns: number[]) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const c = createCanvas(1600, 1200);
  const g = c.getContext("2d");
  for (let i = 0; i < 30000; i++) {
    g.fillStyle = `hsl(${(i * 47) % 360} 60% ${30 + (i % 50)}%)`;
    g.fillRect((i * 131) % 1600, (i * 73) % 1200, 9, 9);
  }
  const photo = await doc.embedJpg(await c.encode("jpeg", 98));
  for (const turn of turns) {
    const page = doc.addPage([595, 842]);
    for (let i = 0; i < 8; i++)
      page.drawText("Le contrat est conclu pour douze mois.", {
        x: 300 + (turn === 90 ? i * 16 : turn === 180 ? 100 : -200),
        y: 400 + (turn === 90 ? 0 : i * 16),
        size: 11,
        font,
        rotate: degrees(turn),
      });
    page.drawImage(photo, { x: 60, y: 60, width: 240, height: 180 });
  }
  doc.getPages().at(-1)!.setRotation(degrees(90));
  return doc.save();
}

/** Chaque page telle qu'elle s'affiche, en petit : largeur, hauteur et niveaux de gris. */
async function shown(bytes: Uint8Array, dpi = 40) {
  const dir = await mkdtemp(join(tmpdir(), "t28-"));
  await writeFile(join(dir, "a.pdf"), bytes);
  await promisify(execFile)("pdftoppm", ["-r", String(dpi), "-png", "a.pdf", "p"], { cwd: dir });
  const pages = [];
  for (const f of (await readdir(dir)).filter((n) => n.endsWith(".png")).sort()) {
    const img = await loadImage(await readFile(join(dir, f)));
    const c = createCanvas(img.width, img.height);
    c.getContext("2d").drawImage(img, 0, 0);
    pages.push({ w: img.width, h: img.height, px: c.getContext("2d").getImageData(0, 0, img.width, img.height).data });
  }
  await rm(dir, { recursive: true, force: true });
  return pages;
}

it.each([
  ["equilibre", [0, 90, 90, 90]],
  ["equilibre", [0, 90, 90, 180, 0]],
  ["maximal", [0, 90, 90, 180, 0]],
])("compression %s, textes %j : aucune page ne tourne", async (niveau, turns) => {
  const bytes = await mixed(turns);
  const r = await runPdfTool(owner, "compresser", [{ name: "a.pdf", bytes }], { niveau });
  const out = new Uint8Array((await readResult(owner, r.token!, 0))!.data);
  expect(out.length).toBeLessThan(bytes.length / 2);
  const [a, b] = [await shown(bytes), await shown(out)];
  expect(b.map((p) => [p.w, p.h])).toEqual(a.map((p) => [p.w, p.h]));
  a.forEach((page, i) => {
    let gap = 0;
    page.px.forEach((v, k) => (gap += Math.abs(v - b[i]!.px[k]!)));
    expect(gap / page.px.length, `page ${i + 1}`).toBeLessThan(4);
  });
});

// Vraie lecture OCR de la page, plusieurs fois : 15 à 30 s mesurées sur les machines de la CI.
it.each([0.35, 0.16])(
  "page aux trois quarts dans l'ombre (%d) : tous les noms sont masqués",
  async (light) => {
    const c = createCanvas(1240, 1754);
    const g = c.getContext("2d");
    g.fillStyle = "#eee";
    g.fillRect(0, 0, 1240, 1754);
    g.fillStyle = "#222";
    g.font = "30px Helvetica, Arial, sans-serif";
    const at = Array.from({ length: 7 }, (_, i) => 320 + i * 190);
    for (let y = 130; y < 1650; y += 63.33) g.fillText("Contrat de travail entre la brasserie et le salarié", 130, y);
    g.fillStyle = "#eee";
    for (const y of at) g.fillRect(120, y - 45, 1000, 70);
    g.fillStyle = "#222";
    for (const y of at) g.fillText("Entre la brasserie et Dupontel pour le service", 130, y);
    g.filter = "blur(12px)";
    g.fillStyle = `rgba(0,0,0,${1 - light})`;
    g.fillRect(-50, 420, 1400, 1400);
    g.filter = "none";
    // Le grain d'une photo de téléphone.
    const px = g.getImageData(0, 0, 1240, 1754);
    for (let i = 0, r = 7; i < px.data.length; i += 4) {
      r = (r * 48271) % 2147483647;
      for (let k = i; k < i + 3; k++) px.data[k] = px.data[k]! + (r % 13) - 6;
    }
    g.putImageData(px, 0, 0);
    const doc = await PDFDocument.create();
    const image = await doc.embedJpg(await c.encode("jpeg", 90));
    doc.addPage([595, 842]).drawImage(image, { x: 0, y: 0, width: 595, height: 842 });
    const r = await runPdfTool(owner, "caviarder", [{ name: "a.pdf", bytes: await doc.save() }], {
      termes: "Dupontel",
    });
    const [out] = await shown(new Uint8Array((await readResult(owner, r.token!, 0))!.data), 150);
    // Au milieu du nom, sous le cache, tout est du même gris.
    for (const y of at) {
      const row = Array.from({ length: 60 }, (_, i) => out!.px[((y - 11) * out!.w + 445 + i) * 4]!);
      expect(Math.max(...row) - Math.min(...row), `ligne ${y}`).toBeLessThan(12);
    }
  },
  90_000,
);
