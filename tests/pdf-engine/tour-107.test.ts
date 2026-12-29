import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, rgb } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { renderPage } from "@/lib/pdf-engine/page-raster";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";
import { darkPages } from "@/lib/pdf-engine/tools-marks";

const owner = { organizationId: "o-tour-107", userId: "u" };
/** En pixels entiers à 100 points par pouce : un bord à demi couvert donnerait un liseré clair. */
const SHEET: [number, number] = [576, 864];
let dir = "";
beforeAll(async () => void (dir = await mkdtemp(join(tmpdir(), "tour-107-"))));
afterAll(() => rm(dir, { recursive: true, force: true }));

/** Page d'un seul fond passée dans l'outil, puis plus clair et plus foncé de ses points. */
async function marked(tool: string, options: Record<string, string>, shade: number, size: [number, number]) {
  const doc = await PDFDocument.create();
  doc.addPage(size).drawRectangle({ x: 0, y: 0, width: size[0], height: size[1], color: rgb(shade, shade, shade) });
  const r = await runPdfTool(owner, tool, [{ name: "a.pdf", bytes: await doc.save() }], options);
  const file = join(dir, "r.pdf");
  await writeFile(file, (await readResult(owner, r.token!, 0))!.data);
  const seen = (await renderPage(dir, file, 1, 100, true))!;
  let [low, high] = [255, 0];
  for (const v of seen.data) [low, high] = [Math.min(low, v), Math.max(high, v)];
  return { r, low, high };
}

// Chantier 20, tour 107 : sur un menu au fond sombre, le numéro et le filigrane foncés ne se voyaient pas.
describe("numéro et filigrane lisibles sur tous les fonds", () => {
  it("numéro : clair sur un fond sombre, foncé sur le papier", async () => {
    expect((await marked("numeroter", {}, 0.1, SHEET)).high).toBeGreaterThan(200);
    const paper = await marked("numeroter", {}, 1, SHEET);
    expect(paper.low).toBeLessThan(110);
  });
  it("filigrane au réglage normal : se voit sur un fond sombre comme sur le papier", async () => {
    const night = await marked("filigrane", {}, 0.1, SHEET);
    expect(night.high - night.low).toBeGreaterThan(25);
    const paper = await marked("filigrane", {}, 1, SHEET);
    expect(paper.high - paper.low).toBeGreaterThan(20);
  });
  it("long document clair puis sombre : la fin est reconnue sombre aussi", async () => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < 450; i++) {
      const page = doc.addPage([72, 72]);
      if (i >= 300) page.drawRectangle({ x: 0, y: 0, width: 72, height: 72, color: rgb(0.1, 0.1, 0.1) });
    }
    const file = join(dir, "long.pdf");
    await writeFile(file, await doc.save());
    const all = Array.from({ length: 450 }, (_, i) => i + 1);
    expect([...(await darkPages(dir, file, all))]).toEqual(all.slice(300));
  });
  it.each(["haut-droite", "bas-droite"])("bandeau très bas (%s) : le numéro reste dans la page", async (position) => {
    const { r, low } = await marked("numeroter", { position, format: "page" }, 1, [144, 18]);
    expect(r.verdict).toBe("ok");
    expect(low).toBeLessThan(140);
  });
});
