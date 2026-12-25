/** Tour 32 : un scan posé de travers est lu comme un scan droit, dans tous les outils qui lisent une image. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { unzipSync } from "fflate";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-tour32", userId: "u-tour32" };
const ROWS = [
  ["Fournisseur", "Produit", "Commande", "Montant"],
  ["Dupont", "Tomates", "Lundi", "125,40"],
  ["Martin", "Farine", "Mardi", "318,75"],
  ["Bernard", "Fromage", "Jeudi", "642,10"],
  ["Lefebvre", "Boissons", "Vendredi", "987,60"],
  ["Garnier", "Serviettes", "Samedi", "254,30"],
  ["Rousseau", "Volaille", "Dimanche", "473,85"],
  ["Fontaine", "Vaisselle", "Mercredi", "816,20"],
];
const WORDS = ROWS.flat();
const [W, H] = [1654, 2339];
const at = (row: number, col: number) => ({ x: 260 + col * 300, y: 500 + row * 170 });

/** Page A4 scannée à 200 points par pouce, posée de travers de `deg` (sens horaire) ; `shade` : une ombre en biais. */
async function scan(deg: number, shade = false): Promise<Uint8Array> {
  const side = Math.abs(deg) > 45;
  const [w, h] = side ? [H, W] : [W, H];
  const c = createCanvas(w, h);
  const g = c.getContext("2d");
  g.fillStyle = "#fdfdfb";
  g.fillRect(0, 0, w, h);
  g.translate(w / 2, h / 2);
  g.rotate((deg * Math.PI) / 180);
  g.translate(-W / 2, -H / 2);
  g.fillStyle = "#1a1a1a";
  g.font = "36px 'Liberation Sans', Arial, sans-serif";
  ROWS.forEach((r, i) => r.forEach((t, k) => g.fillText(t, at(i, k).x, at(i, k).y)));
  if (shade) {
    g.resetTransform();
    g.globalCompositeOperation = "multiply";
    g.fillStyle = "#555";
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(w, 0);
    g.lineTo(0, h);
    g.fill();
  }
  const d = await PDFDocument.create();
  const page = d.addPage([w * 0.36, h * 0.36]);
  page.drawImage(await d.embedJpg(c.toBuffer("image/jpeg", 88)), { x: 0, y: 0, width: w * 0.36, height: h * 0.36 });
  return d.save();
}
async function run(tool: string, bytes: Uint8Array, options: Record<string, string> = {}) {
  const r = await runPdfTool(owner, tool, [{ name: "a.pdf", bytes }], options);
  expect(r.verdict, JSON.stringify([r.rejected, r.files])).not.toBe("echec");
  return Buffer.from((await readResult(owner, r.token!, 0))!.data);
}
async function redact(bytes: Uint8Array, terms: string[]) {
  const r = await runPdfTool(owner, "caviarder", [{ name: "a.pdf", bytes }], { termes: terms.join(";") });
  const details = r.files.flatMap((f) => f.checks.map((c) => c.detail));
  return { data: (await readResult(owner, r.token!, 0))!.data, details };
}
function poppler(pdf: Uint8Array, ...args: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), "tour32-"));
  try {
    writeFileSync(join(dir, "a.pdf"), pdf);
    return execFileSync("pdftotext", [...args, join(dir, "a.pdf"), "-"]).toString("utf8");
  } finally {
    rmSync(dir, { recursive: true });
  }
}
const found = (text: string) => WORDS.filter((w) => text.includes(w)).length;

describe("scan posé de travers", () => {
  it.each([7, -12, 97])("« Rendre un scan cherchable » à %i° : chaque mot est cherchable, à sa place", async (deg) => {
    const boxes = poppler(await run("ocr-pdf", await scan(deg)), "-bbox");
    expect(found(boxes)).toBeGreaterThanOrEqual(WORDS.length - 1);
    const seen = [...boxes.matchAll(/xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)">([^<]*)</g)];
    const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
    const [w, h] = Math.abs(deg) > 45 ? [H, W] : [W, H];
    ROWS.forEach((r, i) =>
      r.forEach((t, k) => {
        const m = seen.find((x) => x[5] === t);
        if (!m) return;
        const wide = createCanvas(1, 1).getContext("2d");
        wide.font = "36px 'Liberation Sans', Arial, sans-serif";
        const [dx, dy] = [at(i, k).x + wide.measureText(t).width / 2 - W / 2, at(i, k).y - 13 - H / 2];
        const [x, y] = [(w / 2 + dx * c - dy * s) * 0.36, (h / 2 + dx * s + dy * c) * 0.36];
        const gap = Math.hypot((Number(m[1]) + Number(m[3])) / 2 - x, (Number(m[2]) + Number(m[4])) / 2 - y);
        expect(gap, t).toBeLessThan(8);
      }),
    );
  });

  it("« Lire le texte » d'un scan penché de 8°", async () => {
    expect(found((await run("ocr-texte", await scan(8))).toString("utf8"))).toBeGreaterThanOrEqual(WORDS.length - 1);
  });

  it("« Caviarder » : aucun des mots demandés ne reste lisible, les autres restent", async () => {
    const terms = ["Dupont", "Fromage", "Vendredi", "816,20"];
    const { data, details } = await redact(await scan(9), terms);
    expect(details).toContain("4 mots masqués");
    const text = (await run("ocr-texte", data)).toString("utf8");
    expect(terms.filter((t) => text.includes(t))).toEqual([]);
    expect(found(text)).toBeGreaterThanOrEqual(WORDS.length - terms.length - 2);
  }, 90_000);

  it.each([0, 9])(
    "« Caviarder » à %i° : un mot traversé par le bord d'une ombre est masqué et compté",
    async (deg) => {
      const { details } = await redact(await scan(deg, true), ["Jeudi", "Vaisselle", "Montant", "Volaille"]);
      expect(details).toContain("4 mots masqués");
      expect(details.join(" ")).not.toContain("vérifiez l'orthographe");
    },
    90_000,
  );

  it("« PDF en Excel » : les colonnes sont retrouvées", async () => {
    const zip = unzipSync(await run("pdf-vers-excel", await scan(6)));
    const sheet = Object.entries(zip).flatMap(([n, b]) =>
      n.endsWith(".xml") ? [Buffer.from(b).toString("utf8")] : [],
    );
    expect(found(sheet.join(" ").replaceAll(/(\d)\.(\d)/g, "$1,$2")) + 3).toBeGreaterThanOrEqual(WORDS.length - 1);
  });

  it("« PDF en Word » : le texte est modifiable", async () => {
    const zip = unzipSync(await run("pdf-vers-word", await scan(-7)));
    expect(found(Buffer.from(zip["word/document.xml"]!).toString("utf8"))).toBeGreaterThanOrEqual(WORDS.length - 1);
  });
});
