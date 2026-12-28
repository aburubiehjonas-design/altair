import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { runPdfTool } from "@/lib/pdf-engine/run";

// Audit 360°, chantier 13, tour 88 (C13-198) : entre deux pages d'un long PDF, les autres personnes sont servies.
const vu = vi.hoisted(() => ({
  tour: 0,
  textes: [] as number[],
  traits: [] as number[],
  soulignes: [] as number[],
  paragraphes: [] as number[],
}));
vi.mock("@/lib/pdf-engine/ruled", async (original) => {
  const vrai = await original<typeof import("@/lib/pdf-engine/ruled")>();
  return {
    ...vrai,
    pageRules: (...a: Parameters<typeof vrai.pageRules>) => (vu.traits.push(vu.tour), vrai.pageRules(...a)),
  };
});
vi.mock("@/lib/pdf-engine/word-layout", async (original) => {
  const vrai = await original<typeof import("@/lib/pdf-engine/word-layout")>();
  return {
    ...vrai,
    parseLayout: (html: string) => {
      const pages = vrai.parseLayout(html);
      vu.textes.push(...pages.map(() => vu.tour));
      return pages;
    },
    markedWords: (...a: Parameters<typeof vrai.markedWords>) => (vu.soulignes.push(vu.tour), vrai.markedWords(...a)),
  };
});

vi.mock("@/lib/pdf-engine/word-page", async (original) => {
  const vrai = await original<typeof import("@/lib/pdf-engine/word-page")>();
  return {
    ...vrai,
    pageItems: (...a: Parameters<typeof vrai.pageItems>) => (vu.paragraphes.push(vu.tour), vrai.pageItems(...a)),
  };
});

let dir = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "altair-word-long-"));
  process.env.ALTAIR_PDF_WORK_DIR = dir;
});
afterAll(() => {
  delete process.env.ALTAIR_PDF_WORK_DIR;
  rmSync(dir, { recursive: true, force: true });
});

const PAGES = 12;
/** Convertit un document de 12 pages pendant qu'un compteur tourne à chaque fois que le serveur peut répondre. */
async function convertir(outil: "pdf-vers-word" | "pdf-vers-excel", options: Record<string, string>) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let n = 1; n <= PAGES; n++)
    doc.addPage([595, 842]).drawText(`Page ${n}, une phrase pour cette page.`, { x: 50, y: 700, size: 11, font });
  const bytes = await doc.save();
  Object.assign(vu, { textes: [], traits: [], soulignes: [], paragraphes: [] });
  let fini = false;
  const compter = () => {
    vu.tour++;
    if (!fini) setImmediate(compter);
  };
  setImmediate(compter);
  const r = await runPdfTool({ organizationId: "org-long", userId: "u" }, outil, [{ name: "a.pdf", bytes }], options);
  fini = true;
  expect(r.files).toHaveLength(1);
}
/** Un numéro de tour différent par page : le serveur a répondu entre les deux. */
const uneParTour = (tours: number[]) => {
  expect(tours.length).toBeGreaterThanOrEqual(PAGES);
  expect(new Set(tours).size).toBe(tours.length);
};

it("PDF en Word : chaque page est lue et écrite à son tour, jamais plusieurs d'une traite", async () => {
  await convertir("pdf-vers-word", { rendu: "modifiable" });
  uneParTour(vu.textes);
  uneParTour(vu.traits);
  uneParTour(vu.soulignes);
  uneParTour(vu.paragraphes);
});

it("PDF en Excel : de même", async () => {
  await convertir("pdf-vers-excel", {});
  uneParTour(vu.textes);
  uneParTour(vu.traits);
});
