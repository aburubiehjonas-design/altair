import { mkdtempSync, mkdirSync, existsSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lineDiff, pairPages } from "@/lib/pdf-engine/diff";
import { sweepWorkDirs } from "@/lib/pdf-engine/exec";
import { changedShare } from "@/lib/pdf-engine/page-raster";

const doc = (n: number, lines = 3) =>
  Array.from({ length: n }, (_, p) => Array.from({ length: lines }, (_, i) => `Article ${p}-${i}`).join("\n"));

describe("pages de deux versions mises face à face", () => {
  it("une page ajoutée ou retirée au milieu ne décale pas les suivantes", async () => {
    const a = doc(5);
    const b = [...a.slice(0, 2), "Annexe neuve", ...a.slice(2)];
    expect(await pairPages(a, b)).toEqual([
      { a: 1, b: 1 },
      { a: 2, b: 2 },
      { a: null, b: 3 },
      { a: 3, b: 4 },
      { a: 4, b: 5 },
      { a: 5, b: 6 },
    ]);
    expect((await pairPages(b, a)).filter((p) => p.b === null)).toEqual([{ a: 3, b: null }]);
  });
  it("une page dont un montant change reste en face de la sienne", async () => {
    const a = ["Garde", "Total 12,50", "Fin"];
    const b = ["Garde", "Préambule", "Total 13,50", "Fin"];
    expect(await pairPages(a, b)).toContainEqual({ a: 2, b: 3 });
  });
  it("des scans, sans texte, suivent leur rang", async () => {
    expect(await pairPages(["", ""], ["", "", ""])).toHaveLength(3);
    expect(await pairPages([], ["x"])).toEqual([{ a: null, b: 1 }]);
  });
  it("long document : seule la page ajoutée est annoncée", async () => {
    const a = doc(300, 20);
    const changed = (await lineDiff(a, ["Couverture", ...a])).filter((d) => d.op !== "same");
    expect(changed).toEqual([{ op: "add", page: 1, text: "Couverture" }]);
  });
  it("part des points qui changent", () => {
    const image = (...px: number[]) => ({
      width: px.length / 3,
      height: 1,
      per: 3 as const,
      data: Uint8Array.from(px),
    });
    expect(changedShare(image(0, 0, 0, 255, 255, 255), image(0, 0, 0, 0, 0, 0))).toBe(0.5);
    expect(changedShare(image(0, 0, 0), image(9, 9, 9))).toBe(0);
    expect(changedShare(image(0, 0, 0), image(0, 0, 0, 0, 0, 0))).toBe(1);
    expect(changedShare(image(0, 0, 0), undefined)).toBeNull();
  });
});

describe("dossiers de travail abandonnés", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("effacés une heure après, jamais un travail en cours ni un autre dossier", async () => {
    const root = mkdtempSync(join(tmpdir(), "essai-balai-"));
    vi.stubEnv("ALTAIR_PDF_WORK_DIR", root);
    try {
      const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
      for (const n of ["altair-pdf-abc123", "altair-pdf-xyz789", "altair-pdf-resultats", "autre"]) {
        mkdirSync(join(root, n));
        if (n !== "altair-pdf-xyz789") utimesSync(join(root, n), old, old);
      }
      await sweepWorkDirs();
      expect(
        ["altair-pdf-abc123", "altair-pdf-xyz789", "altair-pdf-resultats", "autre"].map((n) =>
          existsSync(join(root, n)),
        ),
      ).toEqual([false, true, true, true]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("« Comparer » ne montre que ce qui a vraiment changé", () => {
  const changed = async (a: string, b: string) =>
    (await lineDiff([a], [b])).filter((d) => d.op !== "same").map((d) => `${d.op} ${d.text}`);

  it("un mot ajouté ne signale pas les lignes seulement décalées", async () => {
    const a = "Cette clause s'applique pendant\ntoute la durée du bail et\npour chaque partie.";
    const b = "Cette clause s'applique sauf\npendant toute la durée du bail\net pour chaque partie.";
    expect(await changed(a, b)).toEqual(["add Cette clause s'applique sauf"]);
  });

  it("apostrophes, guillemets, tirets et espaces d'un autre style : même texte", async () => {
    expect(await changed('L\'accord "Midi" - 2026', "L’accord « Midi » – 2026")).toEqual([]);
  });

  it("un montant changé reste signalé des deux côtés", async () => {
    expect(await changed("Loyer 2 450,00 €\nCharges 100,00 €", "Loyer 2 540,00 €\nCharges 100,00 €")).toEqual([
      "del Loyer 2 450,00 €",
      "add Loyer 2 540,00 €",
    ]);
  });
});
