import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeAll, expect, it } from "vitest";
import { runEngine, withJobContext } from "@/lib/pdf-engine/exec";
import { runPdfTool } from "@/lib/pdf-engine/run";

// C13-161, C13-162 : l'espace de travail d'un outil est plafonné, et un outil trop long ou annulé s'arrête vraiment.
const MB = 1024 * 1024;
const saved = process.env.ALTAIR_PDF_WORK_DIR;
let root = "";
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "altair-disque-"));
  process.env.ALTAIR_PDF_WORK_DIR = root;
});
afterAll(() => {
  if (saved === undefined) delete process.env.ALTAIR_PDF_WORK_DIR;
  else process.env.ALTAIR_PDF_WORK_DIR = saved;
  rmSync(root, { recursive: true, force: true });
});

/** Octets présents sous `dir`, sous-dossiers compris ; un fichier effacé pendant la lecture compte pour rien. */
const written = (dir: string) =>
  readdirSync(dir, { recursive: true }).reduce<number>(
    (s, f) => s + (statSync(join(dir, String(f)), { throwIfNoEntry: false })?.size ?? 0),
    0,
  );
/** Photo pleine de grain : elle ne se compresse pas. */
function photo(seed: number, side = 500) {
  const ctx = createCanvas(side, side).getContext("2d");
  const px = ctx.createImageData(side, side);
  for (let i = 0; i < px.data.length; i++) px.data[i] = i % 4 === 3 ? 255 : (i * seed) % 251;
  ctx.putImageData(px, 0, 0);
  return ctx.canvas.toBuffer("image/jpeg", 100);
}

/** `gs` occupé une minute, sans rien écrire. */
const busy = (dir: string, timeoutMs?: number) =>
  runEngine(
    "gs",
    ["-q", "-dSAFER", "-dBATCH", "-dNODISPLAY", "-c", "realtime 60000 add { dup realtime lt { exit } if } loop"],
    {
      cwd: dir,
      timeoutMs,
    },
  );

it("un outil trop long est arrêté à son délai, sans attendre qu'il finisse", async () => {
  const since = Date.now();
  await expect(busy(mkdtempSync(join(root, "delai-")), 1000)).rejects.toThrow("a dépassé ses limites");
  expect(Date.now() - since).toBeLessThan(10_000);
}, 90_000);

it("« Annuler » arrête l'outil en cours, sans attendre qu'il finisse", async () => {
  const cancel = new AbortController();
  const since = Date.now();
  setTimeout(() => cancel.abort(), 1000);
  const run = withJobContext({ signal: cancel.signal }, () => busy(mkdtempSync(join(root, "annuler-"))));
  await expect(run).rejects.toThrow("Traitement annulé");
  expect(Date.now() - since).toBeLessThan(10_000);
}, 90_000);

it("un outil qui écrit trop de fichiers est arrêté, et le dit", async () => {
  const dir = mkdtempSync(join(root, "outil-"));
  const run = runEngine(
    "gs",
    ["-q", "-dSAFER", "-dBATCH", "-dNOPAUSE", "-sDEVICE=ppmraw", "-g2000x2000", "-o", "p-%d.ppm"].concat(
      "-c",
      "1 1 2000 { pop showpage } for",
    ),
    { cwd: dir, maxDiskBytes: 100 * MB },
  );
  await expect(run).rejects.toThrow("divisez-le en plusieurs parties");
  expect(written(dir)).toBeGreaterThan(100 * MB);
  expect(written(dir)).toBeLessThan(8000 * MB);
}, 60_000);

it("un seul fichier trop gros est arrêté aussi", async () => {
  const dir = mkdtempSync(join(root, "fichier-"));
  const run = runEngine(
    "gs",
    ["-q", "-dSAFER", "-dBATCH", "-dNOPAUSE", "-sDEVICE=ppmraw", "-g8000x8000", "-o", "p.ppm", "-c", "showpage"],
    { cwd: dir, maxDiskBytes: 20 * MB },
  );
  await expect(run).rejects.toThrow("trop");
  expect(written(dir)).toBeLessThanOrEqual(20 * MB);
}, 60_000);

it("« Extraire les images » n'écrit qu'une fois une image reprise sur toutes les pages", async () => {
  const doc = await PDFDocument.create();
  const [logo, other] = [await doc.embedJpg(photo(7919)), await doc.embedJpg(photo(104729))];
  for (let i = 0; i < 400; i++) {
    const page = doc.addPage([100, 100]);
    page.drawImage(logo, { x: 0, y: 0, width: 50, height: 50 });
    if (i === 250) page.drawImage(other, { x: 50, y: 50, width: 50, height: 50 });
  }
  const bytes = new Uint8Array(await doc.save());
  let most = 0;
  const watch = setInterval(() => (most = Math.max(most, written(root))), 20);
  const before = written(root);
  const run = await runPdfTool({ organizationId: "o", userId: "u" }, "extraire-images", [{ name: "a.pdf", bytes }], {});
  clearInterval(watch);
  expect(run.notes[0]).toContain("2 images extraites");
  // Quelques copies du document, et non une photo par page.
  expect(most - before).toBeLessThan(bytes.length * 10);
}, 60_000);
