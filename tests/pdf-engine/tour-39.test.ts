/** Tour 39 : quantité d'un seul chiffre, seule dans sa case (facture fictive sans filets, photographiée de côté). Tesseract la saute. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-tour39", userId: "u-tour39" };
async function run(tool: string, name: string, bytes: Uint8Array, options: Record<string, string> = {}) {
  const r = await runPdfTool(owner, tool, [{ name, bytes }], options);
  expect(r.verdict, JSON.stringify([r.rejected, r.files])).not.toBe("echec");
  return new Uint8Array((await readResult(owner, r.token!, 0))!.data);
}

it("« Rendre un scan cherchable » garde les quantités d'un seul chiffre, chacune sur sa ligne", async () => {
  const photo = new Uint8Array(readFileSync("tests/fixtures/deformee/quantites.png"));
  const out = await run("ocr-pdf", "a.pdf", await run("images-vers-pdf", "a.png", photo, { page: "image" }));
  const dir = mkdtempSync(join(tmpdir(), "tour39-"));
  try {
    writeFileSync(join(dir, "a.pdf"), out);
    const text = execFileSync("pdftotext", ["-bbox", join(dir, "a.pdf"), "-"]).toString("utf8");
    const words = [...text.matchAll(/xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]+)</g)].map(
      (m) => ({ x: Number(m[1]), y: (Number(m[2]) + Number(m[4])) / 2, text: m[5]! }),
    );
    // Colonne « Qté », de haut en bas : 6, 1, 6 et 4 n'étaient pas lus.
    const column = words.filter((w) => w.x > 330 && w.x < 350 && /^\d+$/.test(w.text)).sort((a, b) => a.y - b.y);
    expect(column.map((w) => w.text)).toEqual(["6", "19", "24", "13", "1", "6", "20", "4"]);
    const gaps = column.slice(1).map((w, i) => w.y - column[i]!.y);
    for (const gap of gaps) expect(Math.abs(gap - 24)).toBeLessThan(4);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);
