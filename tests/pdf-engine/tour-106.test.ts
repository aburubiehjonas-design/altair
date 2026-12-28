import { PDFDocument, degrees } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runEngine } from "@/lib/pdf-engine/exec";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "o-tour-106", userId: "u" };
let dir = "";
beforeAll(async () => void (dir = await mkdtemp(join(tmpdir(), "tour-106-"))));
afterAll(() => rm(dir, { recursive: true, force: true }));

/** Ajoute un texte à une page vide et relit les mots du résultat, avec leur place. */
async function added(size: [number, number], angle: number, e: { x: number; y: number; s: number; v: string }) {
  const doc = await PDFDocument.create();
  doc.addPage(size).setRotation(degrees(angle));
  const r = await runPdfTool(owner, "modifier", [{ name: "a.pdf", bytes: await doc.save() }], {
    modifs: JSON.stringify([{ t: "texte", p: 1, c: "noir", ...e }]),
  });
  const file = join(dir, "r.pdf");
  await writeFile(file, (await readResult(owner, r.token!, 0))!.data);
  const read = await runEngine("pdftotext", ["-q", "-bbox", file, "-"], { cwd: dir });
  const words = [
    ...read.stdout
      .toString("utf8")
      .matchAll(/xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)">([^<]*)</g),
  ];
  return { r, words: words.map((m) => ({ box: m.slice(1, 5).map(Number), text: m[5] })) };
}

// Chantier 20, tour 106 : le texte écrit près d'un bord sortait coupé, sans un mot, ou faisait dire la page « abîmée ».
describe("texte ajouté au bord de la page", () => {
  it.each([
    [0, 0.9, 0.5],
    [0, 1, 1],
    [90, 0.98, 0.99],
    [180, 0.98, 0.99],
    [270, 0.98, 0.99],
  ])("page tournée de %i°, en %f × %f : il se lit en entier", async (angle, x, y) => {
    const { r, words } = await added([600, 800], angle, { x, y, s: 12, v: "Bonjour monsieur\n12,50 €" });
    expect(words.map((w) => w.text).join(" ")).toBe("Bonjour monsieur 12,50 €");
    expect(r.verdict).toBe("ok");
    const [w, h] = angle % 180 ? [800, 600] : [600, 800];
    for (const { box } of words) {
      expect(Math.min(...box)).toBeGreaterThanOrEqual(0);
      expect(box[2]).toBeLessThanOrEqual(w + 0.1);
      expect(box[3]).toBeLessThanOrEqual(h + 0.1);
    }
  });
  it("plus large que la page : le résultat le dit, sans accuser la page", async () => {
    const { r } = await added([60, 60], 0, { x: 0.1, y: 0.1, s: 40, v: "Confidentiel" });
    expect(r.verdict).toBe("attention");
    expect(r.files[0]!.checks.find((c) => c.label === "Textes ajoutés")?.detail).toContain("plus grand que la page");
  });
});
