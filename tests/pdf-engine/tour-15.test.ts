/** Tour 15 : écritures de droite à gauche et plans de grand format. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { PDFDocument, PDFName } from "pdf-lib";
import { afterAll, beforeAll, expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-tour-15", userId: "user-tour-15" };
let dir = "";
beforeAll(() => void (dir = mkdtempSync(join(tmpdir(), "tour-15-"))));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const WORDS = ["مرحبا", "بالعالم"];
/** Une ligne arabe dessinée de gauche à droite, comme l'écrivent les logiciels : chaque lettre est un carré gris. */
async function arabic(): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  const page = d.addPage([400, 200]);
  const { context } = d;
  const letters = [...new Set(WORDS.join(""))];
  const code = (c: string) => (c === " " ? 32 : 65 + letters.indexOf(c));
  const hex = (n: number, size: number) => n.toString(16).padStart(size, "0");
  const map = [" ", ...letters].map((c) => `<${hex(code(c), 2)}> <${hex(c.codePointAt(0)!, 4)}>`);
  const font = context.obj({
    ...{ Type: "Font", Subtype: "Type3", FontBBox: [0, 0, 1000, 1000], FontMatrix: [0.001, 0, 0, 0.001, 0, 0] },
    ...{ FirstChar: 32, LastChar: 96, Widths: Array.from({ length: 65 }, () => 600), Resources: {} },
    CharProcs: {
      vide: context.register(context.stream("600 0 d0")),
      carre: context.register(context.stream("600 0 d0 0.6 g 50 0 500 700 re f")),
    },
    Encoding: { Type: "Encoding", Differences: [32, "vide", ...letters.flatMap((_, i) => [65 + i, "carre"])] },
    ToUnicode: context.register(
      context.stream(
        `/CIDInit /ProcSet findresource begin begincmap 1 begincodespacerange <00> <ff> endcodespacerange ${map.length} beginbfchar\n${map.join("\n")}\nendbfchar endcmap end`,
      ),
    ),
  });
  page.node.setFontDictionary(PDFName.of("F1"), context.register(font));
  const drawn = [...WORDS.join(" ")].reverse().map((c) => hex(code(c), 2));
  page.node.addContentStream(context.register(context.stream(`BT /F1 20 Tf 50 100 Td <${drawn.join("")}> Tj ET`)));
  return d.save();
}
const run = (tool: string, bytes: Uint8Array, o: Record<string, string>) =>
  runPdfTool(owner, tool, [{ name: "a.pdf", bytes }], o);
const first = async (r: Awaited<ReturnType<typeof run>>) =>
  new Uint8Array((await readResult(owner, r.token!, 0))!.data);
/** Part de points noirs entre deux abscisses de la ligne, en points du PDF. */
function black(pdf: Uint8Array, x0: number, x1: number, page = 1): number {
  const file = join(dir, "a.pdf");
  writeFileSync(file, pdf);
  const area = ["-x", String(x0), "-y", "88", "-W", String(x1 - x0), "-H", "10"];
  const pgm = execFileSync("pdftoppm", ["-gray", "-r", "72", "-f", String(page), "-l", String(page), ...area, file]);
  const dots = pgm.subarray(pgm.length - (x1 - x0) * 10);
  return dots.filter((v) => v < 60).length / dots.length;
}

it("caviarder : un mot ou une phrase en arabe est noirci, le mot voisin reste", async () => {
  const src = await arabic();
  // 12 points par lettre : « بالعالم » à gauche (50 à 134), « مرحبا » à droite (146 à 206).
  const one = await run("caviarder", src, { termes: WORDS[0]! });
  expect(one.files[0]!.checks.find((c) => c.label.startsWith("À vérifier"))).toBeUndefined();
  const masked = await first(one);
  expect(black(masked, 150, 200)).toBe(1);
  expect(black(masked, 55, 130)).toBe(0);
  const both = await first(await run("caviarder", src, { termes: WORDS.join(" ") }));
  expect([black(both, 150, 200), black(both, 55, 130)]).toEqual([1, 1]);
});

it("PDF en Word : l'arabe s'écrit dans l'ordre de lecture", async () => {
  const xml = new TextDecoder().decode(
    unzipSync(await first(await run("pdf-vers-word", await arabic(), {})))["word/document.xml"],
  );
  expect(xml).toContain(WORDS.join(" "));
  expect(xml).toContain("<w:rtl/>");
});

it("plan A0 : numéro de page et filigrane à l'échelle de la feuille", async () => {
  const d = await PDFDocument.create();
  d.addPage([2384, 3370]);
  d.addPage([595, 842]);
  const src = await d.save();
  const height = async (tool: string, page: number) => {
    const file = join(dir, "plan.pdf");
    writeFileSync(file, await first(await run(tool, src, { texte: "COPIE", format: "n" })));
    const out = execFileSync("pdftotext", ["-bbox", "-f", String(page), "-l", String(page), file, "-"]).toString();
    const [, y0, y1] = /yMin="([\d.]+)"[^>]*yMax="([\d.]+)"/.exec(out)!;
    return Number(y1) - Number(y0);
  };
  for (const tool of ["numeroter", "filigrane"])
    expect((await height(tool, 1)) / (await height(tool, 2)), tool).toBeGreaterThan(2.5);
});
