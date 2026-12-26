/** Tour 37 : page photographiée de côté ou gondolée (fictive), remise à plat avant lecture ; masques et texte invisible restent à leur place dans la photo d'origine. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-tour37", userId: "u-tour37" };
const photo = (name: string) => ({ name, bytes: new Uint8Array(readFileSync(`tests/fixtures/deformee/${name}`)) });
async function run(tool: string, input: { name: string; bytes: Uint8Array }, options: Record<string, string> = {}) {
  const r = await runPdfTool(owner, tool, [input], options);
  expect(r.verdict, JSON.stringify([r.rejected, r.files])).not.toBe("echec");
  return { data: (await readResult(owner, r.token!, 0))!.data, checks: r.files[0]!.checks };
}
const count = (text: string, word: string) => text.split(/\s+/).filter((w) => w === word).length;
/** Mots écrits dans les deux images : 198, dont « fromage » dix fois. */
const TOTAL = 198;

/** Point le plus foncé autour de chaque « fromage » : la photo caviardée doit y être toute noire. */
async function render(pdf: Uint8Array, args: string[] = []) {
  const dir = mkdtempSync(join(tmpdir(), "tour37-"));
  try {
    writeFileSync(join(dir, "a.pdf"), pdf);
    execFileSync("pdftoppm", ["-r", "72", "-png", "-singlefile", ...args, join(dir, "a.pdf"), join(dir, "a")]);
    const bbox = execFileSync("pdftotext", ["-bbox", join(dir, "a.pdf"), "-"]).toString("utf8");
    const img = await loadImage(readFileSync(join(dir, "a.png")));
    const g = createCanvas(img.width, img.height).getContext("2d");
    g.drawImage(img, 0, 0);
    return { bbox, gray: (x: number, y: number) => g.getImageData(Math.round(x), Math.round(y), 1, 1).data[0]! };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe.each(["de-cote.png", "gondolee.png"])("Page déformée : %s", (name) => {
  it("« Lire le texte » lit toutes les lignes", async () => {
    const { data, checks } = await run("ocr-texte", photo(name));
    const text = Buffer.from(data).toString("utf8");
    expect(text.split(/\s+/).length).toBeGreaterThan(TOTAL * 0.96);
    expect(count(text, "fromage")).toBe(10);
    expect(checks.find((c) => c.label === "Confiance de la lecture")).toMatchObject({ status: "ok" });
  });

  it("« Rendre un scan cherchable » pose les mots sur ceux de la photo, « Caviarder » les masque au même endroit", async () => {
    const pdf = { name: "page.pdf", bytes: (await run("images-vers-pdf", photo(name), { page: "image" })).data };
    const [searchable, hidden] = [await run("ocr-pdf", pdf), await run("caviarder", pdf, { termes: "fromage" })];
    const { bbox } = await render(searchable.data);
    const words = [...bbox.matchAll(/xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">fromage</g)].map(
      (m) => m.slice(1).map(Number),
    );
    expect(words).toHaveLength(10);
    const black = await render(hidden.data);
    for (const [x0, y0, x1, y1] of words) expect(black.gray((x0! + x1!) / 2, (y0! + y1!) / 2)).toBeLessThan(20);
  }, 120_000);
});

/** Facture fictive aux filets gris, prise très de côté : Tesseract seul y oublie un tiers des montants. */
describe("Facture photographiée de côté", () => {
  it("« Lire le texte » rend chaque ligne avec ses montants", async () => {
    const { data } = await run("ocr-texte", photo("facture-de-cote.png"));
    const lines = Buffer.from(data).toString("utf8").replace(/[ |]/g, "").split("\n");
    for (const [item, total] of [
      ["Tomates", "97,56"],
      ["Citrons", "291,08"],
      ["TotalTTC", "3306,21"],
    ])
      expect(
        lines.find((l) => l.includes(item!)),
        item,
      ).toContain(total);
    const text = lines.join(" ");
    const amounts = ["428,70", "722,64", "944,20", "491,82", "135,87", "21,98", "3133,85", "172,36"];
    expect(amounts.filter((a) => !text.includes(a)).length).toBeLessThanOrEqual(1);
  }, 120_000);
});
