/** Un PDF fabriqué exprès ne bloque plus le serveur et ne remplit plus sa mémoire (audit 360°, C13-084). */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sealSignedPdf } from "@/lib/documents/sign";
import { PdfEngineError } from "@/lib/pdf-engine/exec";
import { MAX_OBJECT_VALUES, MAX_VALUES, OBJECTS_MAX_BYTES, openPdf } from "@/lib/pdf-engine/open-pdf";

const page = "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>\nendobj\n";
const start = `%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n${page}`;
const end = "trailer\n<< /Size 9 /Root 1 0 R >>\nstartxref\n0\n%%EOF\n";
type Part = string | Uint8Array;
const file = (...parts: Part[]) => new Uint8Array(Buffer.concat(parts.map((p) => Buffer.from(p as string, "latin1"))));
const pdf = (...parts: Part[]) => file(start, ...parts, end);
const stream = (dict: string, body: Uint8Array): Part =>
  file(`5 0 obj\n<< ${dict} /Length ${body.length} >>\nstream\n`, body, "\nendstream\nendobj\n");
const flate = (text: Part) => new Uint8Array(deflateSync(text));

/** Des pages qui citent dix fois la même branche, sur sept étages : dix millions de pages en mille octets. */
const tree = () => {
  let s = "%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 10 0 R >>\nendobj\n";
  for (let i = 10; i < 17; i++)
    s += `${i} 0 obj\n<< /Type /Pages /Kids [${`${i + 1} 0 R `.repeat(10)}] /Count 1 >>\nendobj\n`;
  return file(s, "17 0 obj\n<< /Type /Page /Parent 16 0 R /MediaBox [0 0 200 200] >>\nendobj\n", end);
};
/** Un morceau dont la longueur négative ramène la lecture juste avant lui. */
const backwards = () => {
  const inside = "endstream\n7 0 obj\n<< /Length -00 >>\nstream\n";
  return pdf(`6 0 obj\n(x)\nendobj\n${inside.replace("00", String(inside.length))}endstream\nendobj\n`);
};

describe("ouverture d'un PDF", () => {
  // pdf-lib écrit une ligne par objet illisible.
  beforeEach(() => void vi.spyOn(console, "warn").mockImplementation(() => {}));
  afterEach(() => void vi.restoreAllMocks());

  const bomb = () => flate(Buffer.alloc(OBJECTS_MAX_BYTES + 1_000_000, 0x20));
  const traps: [string, () => Uint8Array][] = [
    [
      "des objets qui se décompressent en Go",
      () => pdf(stream("/Type /ObjStm /N 1 /First 4 /Filter /FlateDecode", bomb())),
    ],
    [
      "la même chose, écrite autrement",
      () => pdf(stream("/Type /Obj#53tm /N 1 /First 4 /Filter /FlateDecode", bomb())),
    ],
    [
      "un même objet cité vingt mille fois",
      () => {
        const table = Array.from({ length: 20_000 }, (_, i) => `${100 + i} 0 `).join("");
        const body = flate(`${table}[${"1 ".repeat(100_000)}]`);
        return pdf(stream(`/Type /ObjStm /N 20000 /First ${table.length} /Filter /FlateDecode`, body));
      },
    ],
    [
      "un nombre d'objets géant",
      () => pdf(stream(`/Type /ObjStm /N ${MAX_VALUES * 100} /First 4`, file("1 0 ".repeat(1000)))),
    ],
    ["des chiffres à la suite", () => pdf("1".repeat(300_000), "\n")],
    ["des blancs à la suite", () => pdf("1", " ".repeat(300_000), "x\n")],
    ["des commentaires à la suite", () => pdf("1%".repeat(100_000), "\n")],
    ["des morceaux jamais fermés", () => pdf("5 0 obj\n<<>>stream\nendobj\n".repeat(40_000))],
    ["des textes jamais fermés", () => pdf("5 0 obj (endobj\n".repeat(60_000))],
    ["des objets illisibles à la chaîne", () => pdf("5 0 obj ? endobj\n".repeat(20_000))],
    [
      "des millions de noms",
      () => pdf(`5 0 obj [${Array.from({ length: 150_000 }, (_, i) => `/n${i}`).join("")}]\nendobj\n`),
    ],
    [
      "des numéros d'objet sans fin",
      () => pdf(`5 0 obj [${Array.from({ length: 20_000 }, (_, i) => `${2_000_000 + i} 0 R `).join("")}]\nendobj\n`),
    ],
    ["un seul objet interminable", () => pdf(`5 0 obj [${"1 ".repeat(MAX_OBJECT_VALUES + 1)}]\nendobj\n`)],
    ["un arbre de dix millions de pages", tree],
    ["un arbre de pages qui tourne en rond", () => file(start.replace("[3 0 R]", "[2 0 R]"), end)],
    ["une longueur négative", backwards],
  ];
  it.each(traps)(
    "%s : refusé vite, sans remplir la mémoire",
    async (_, make) => {
      const bytes = make();
      const t = performance.now();
      await expect(openPdf(bytes)).rejects.toBeInstanceOf(PdfEngineError);
      // Moins d'une seconde sur un poste, 7 s vues sur une machine GitHub chargée : la limite vise les minutes de calcul.
      expect(performance.now() - t).toBeLessThan(15_000);
    },
    30_000,
  );

  it("une table qui annonce cent millions de lignes n'en crée aucune", async () => {
    const table = stream("/Type /XRef /Size 9 /Root 1 0 R /W [1 2 1] /Index [0 100000000]", file("abcd"));
    expect((await openPdf(pdf(table))).getPageCount()).toBe(1);
  });

  it("de gros objets à la suite : le serveur répond pendant la lecture", async () => {
    const big = `[${"1 ".repeat(150_000)}]\nendobj\n`;
    const bytes = pdf(Array.from({ length: 20 }, (_, i) => `${20 + i} 0 obj ${big}`).join(""));
    let turns = 0;
    const tick = setInterval(() => turns++, 0);
    await openPdf(bytes);
    clearInterval(tick);
    expect(turns).toBeGreaterThan(9);
  }, 30_000);

  it("un vrai document se lit exactement comme avec pdf-lib", async () => {
    const d = await PDFDocument.create();
    const font = await d.embedFont(StandardFonts.Helvetica);
    for (let i = 0; i < 40; i++) d.addPage().drawText(`Page ${i} (été) : 12,50 €`, { font, x: 20, y: 700 });
    d.setTitle("Fiche de poste");
    for (const useObjectStreams of [true, false]) {
      const bytes = await d.save({ useObjectStreams });
      const [ours, theirs] = [
        await openPdf(bytes, { updateMetadata: false }),
        await PDFDocument.load(bytes, { updateMetadata: false }),
      ];
      const all = (x: PDFDocument) => x.context.enumerateIndirectObjects().map(([r, o]) => `${r} ${o}`);
      expect(all(ours)).toEqual(all(theirs));
      expect(ours.getPageCount()).toBe(40);
      expect(ours.getTitle()).toBe("Fiche de poste");
    }
  });

  it("un document abîmé que pdf-lib sait réparer s'ouvre toujours", async () => {
    const seen = await openPdf(
      pdf("5 0 obj ? endobj\n", "du texte perdu 12 entre deux objets\n", "6 0 obj\n(ok)\nendobj\n"),
    );
    expect(seen.getPageCount()).toBe(1);
  });

  it("un document protégé garde l'erreur attendue par les écrans", async () => {
    const locked = file(
      start,
      "8 0 obj\n<< /Filter /Standard >>\nendobj\n",
      end.replace("/Root", "/Encrypt 8 0 R /Root"),
    );
    await expect(openPdf(locked)).rejects.toThrow(/encrypt/i);
  });

  it("signer un document piégé est refusé, sans bloquer", async () => {
    const seal = sealSignedPdf(tree(), {} as Parameters<typeof sealSignedPdf>[1]);
    await expect(seal).rejects.toBeInstanceOf(PdfEngineError);
  });

  it("aucun autre code n'ouvre un PDF directement avec pdf-lib", () => {
    const direct = readdirSync("src", { recursive: true, encoding: "utf8" })
      .filter((f) => /\.(ts|tsx|mjs|cjs)$/.test(f) && !f.endsWith(join("pdf-engine", "open-pdf.ts")))
      .filter((f) => /PDFDocument\s*\.\s*load\s*\(|PDFParser\b/.test(readFileSync(join("src", f), "utf8")));
    expect(direct).toEqual([]);
  });
});
