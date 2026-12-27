/** Tour 56, « Modifier » : lettres dessinées (Type 3), rangées en deux paquets comme le fait Chrome. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, PDFName, type PDFRef } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { renderPage } from "@/lib/pdf-engine/preview";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-t56", userId: "u1" };
let dir = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "t56-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const LETTERS = ["Prix duo", "0123456789,"];
/** Page dont les mots sont dans un paquet de lettres dessinées et les chiffres dans un autre, à 2 048 unités par taille. */
async function drawnLetters(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 200]);
  const { context } = doc;
  const about = context.register(
    context.obj({ Type: "FontDescriptor", FontName: "AAAAAA+Modele", Flags: 4, Ascent: 950, Descent: -250 }),
  );
  const pack = (letters: string): PDFRef => {
    const procs = context.obj({});
    [...letters].forEach((ch, i) => {
      const ink = ch === " " ? "" : `100 0 ${700 + 40 * i} -1400 re f`;
      procs.set(PDFName.of(`g${i}`), context.register(context.flateStream(`1024 0 0 -1500 1024 0 d1 ${ink}`)));
    });
    const table = [...letters].map((ch, i) => `<${(i + 65).toString(16)}> <00${ch.charCodeAt(0).toString(16)}>`);
    const unicode = `begincmap 1 begincodespacerange <00> <ff> endcodespacerange ${letters.length} beginbfchar ${table.join(" ")} endbfchar endcmap`;
    return context.register(
      context.obj({
        ...{ Type: "Font", Subtype: "Type3", FontDescriptor: about, FontBBox: [0, -1500, 1024, 0] },
        FontMatrix: [1 / 2048, 0, 0, -1 / 2048, 0, 0],
        ...{ FirstChar: 65, LastChar: 64 + letters.length, Widths: [...letters].map(() => 1024), CharProcs: procs },
        Encoding: { Type: "Encoding", Differences: [65, ...[...letters].map((_, i) => PDFName.of(`g${i}`))] },
        ToUnicode: context.register(context.flateStream(unicode)),
      }),
    );
  };
  page.node.setFontDictionary(PDFName.of("F1"), pack(LETTERS[0]!));
  page.node.setFontDictionary(PDFName.of("F2"), pack(LETTERS[1]!));
  const codes = (pick: number, text: string) =>
    [...text].map((ch) => (LETTERS[pick]!.indexOf(ch) + 65).toString(16)).join("");
  const body = `BT /F1 20 Tf 1 0 0 1 40 120 Tm <${codes(0, "Prix du ")}> Tj /F2 20 Tf <${codes(1, "12,50")}> Tj ET`;
  page.node.set(PDFName.of("Contents"), context.register(context.flateStream(body)));
  return doc.save();
}

describe("« Modifier » : lettres dessinées", () => {
  it("réécrit la ligne avec ses propres lettres, à sa taille, sans laisser l'ancien texte", async () => {
    const bytes = await drawnLetters();
    const { lines } = await renderPage({ name: "a.pdf", bytes }, 1);
    expect(lines.map((x) => x.text).join(" ")).toBe("Prix du 12,50");
    const edits = lines.map((x) => ({
      ...{
        t: "remplacer",
        p: 1,
        v: x.text.replace("12,50", "13,75"),
      },
      ...{ o: x.text, f: x.font, s: x.size, k: x.color, a: x.align ?? "g", x: x.x, y: x.y, w: x.w, h: x.h },
    }));
    const r = await runPdfTool(owner, "modifier", [{ name: "a.pdf", bytes }], { modifs: JSON.stringify(edits) });
    expect(r.notes.join(" ")).not.toMatch(/police proche|reste dessous/);
    const out = join(dir, "o.pdf");
    writeFileSync(out, (await readResult(owner, r.token!, 0))!.data);
    const read = execFileSync("pdftotext", ["-bbox", out, "-"]).toString();
    const words = [...read.matchAll(/xMin="([\d.]+)"[^>]*xMax="([\d.]+)"[^>]*>([^<]+)</g)].map((m) => ({
      wide: Number(m[2]) - Number(m[1]),
      t: m[3]!,
    }));
    expect(words.map((w) => w.t).join(" ")).toBe(edits.map((e) => e.v).join(" "));
    // Chaque lettre fait une demi-taille de 20 points.
    for (const w of words) expect(Math.abs(w.wide - 10 * w.t.length)).toBeLessThan(1);
  });
});
