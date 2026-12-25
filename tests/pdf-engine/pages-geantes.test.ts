/**
 * Tour 43 (C13-118, C13-119) : un PDF de quelques Ko peut annoncer des pages de plusieurs mètres, ou la même liste de notes sur
 * mille pages. ALTAIR s'arrête à une limite et reste disponible pour tous ; un document ordinaire n'y perd rien.
 */
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, PDFName } from "pdf-lib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { joinedFiles } from "@/lib/pdf-engine/attachments";
import { RASTER_MAX_BYTES, fittingRuns, renderPage, renderPages } from "@/lib/pdf-engine/page-raster";
import { pageInk } from "@/lib/pdf-engine/qc";
import { changedPages } from "@/lib/pdf-engine/signed-changes";

const A4: [number, number] = [595, 842];
const GIANT: [number, number] = [14_400, 14_400];
let dir: string;
beforeEach(async () => void (dir = await mkdtemp(join(tmpdir(), "pages-geantes-"))));
afterEach(() => rm(dir, { recursive: true, force: true }));

async function saved(doc: PDFDocument) {
  const path = join(dir, "doc.pdf");
  await writeFile(path, await doc.save());
  return path;
}
async function sized(sizes: [number, number][]) {
  const doc = await PDFDocument.create();
  for (const s of sizes) doc.addPage(s).drawText("Bonjour", { x: 40, y: 40 });
  return saved(doc);
}

describe("pages géantes (C13-118)", () => {
  it("rend les pages qui tiennent en mémoire, avant et après les géantes", async () => {
    const path = await sized([A4, GIANT, GIANT, GIANT, GIANT, A4]);
    const seen = await renderPages(dir, path, [[1, 6]], 72, true);
    expect([...seen.keys()].sort()).toEqual([1, 2, 3, 6]);
    expect([...seen.values()].reduce((n, x) => n + x.data.length, 0)).toBeLessThanOrEqual(RASTER_MAX_BYTES);
    expect((await readdir(dir)).filter((f) => f !== "doc.pdf")).toEqual([]);
  });

  it("une seule page démesurée n'est pas rendue ; un plan A0 l'est", async () => {
    const path = await sized([GIANT, [2_384, 3_370]]);
    expect(await renderPage(dir, path, 1, 200, false)).toBeNull();
    expect(await renderPage(dir, path, 2, 100, true)).toMatchObject({ per: 1 });
  });

  it("un lot ordinaire de 20 pages A4 à 100 points par pouce passe en entier", async () => {
    const path = await sized(Array.from({ length: 20 }, () => A4));
    expect(await fittingRuns(dir, path, [[1, 20]], 100, 3)).toEqual([[1, 20]]);
  });

  it("le contrôle final laisse de côté une page démesurée et mesure les autres", async () => {
    const path = await sized([A4, [70_000, 70_000], A4]);
    const [first, huge, last] = await pageInk(dir, path, [1, 2, 3]);
    expect(first).toBeGreaterThan(0);
    expect(huge).toBeNull();
    expect(last).toBeGreaterThan(0);
  });

  it("deux versions signées se comparent par l'empreinte de leurs pages", () => {
    const signed = new Map([
      [1, "a"],
      [2, "b"],
    ] as const);
    const now = new Map([
      [3, "c"],
      [2, "z"],
      [1, "a"],
    ] as const);
    expect(changedPages(signed, now)).toEqual([2, 3]);
  });
});

describe("notes répétées (C13-119)", () => {
  it("une même liste de notes sur des centaines de pages est refusée avec un message clair", async () => {
    const doc = await PDFDocument.create();
    const { context: ctx } = doc;
    const note = ctx.register(ctx.obj({ Type: "Annot", Subtype: "Text", Rect: [0, 0, 1, 1] }));
    const list = ctx.register(ctx.obj(Array.from({ length: 3_000 }, () => note)));
    for (let i = 0; i < 100; i++) doc.addPage(A4).node.set(PDFName.of("Annots"), list);
    await expect(joinedFiles(dir, await saved(doc))).rejects.toThrow("trop de notes");
  });
});
