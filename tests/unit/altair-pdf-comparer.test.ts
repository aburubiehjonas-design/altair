import { mkdtempSync, mkdirSync, existsSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lineDiff, pairPages, splitMoved } from "@/lib/pdf-engine/diff";
import { sweepWorkDirs } from "@/lib/pdf-engine/exec";
import { pageChange } from "@/lib/pdf-engine/page-raster";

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
  it("ligne écrite ailleurs sur la page : dite déplacée, sans cacher un vrai changement", async () => {
    const pairs = [{ a: 1, b: 1 }];
    const lines = await lineDiff(["Total 12,00\nMerci\nBeurre 3,00"], ["Merci\nTotal 12,00\nBeurre 4,00"], pairs);
    const { changed, moved } = splitMoved(
      lines.filter((d) => d.op !== "same"),
      pairs,
    );
    expect(changed.map((d) => `${d.op} ${d.text}`)).toEqual(["del Beurre 3,00", "add Beurre 4,00"]);
    expect(moved).toHaveLength(1);
  });
});

describe("aspect de deux pages", () => {
  const [w, h] = [90, 120];
  const sheet = (...inks: [number, number, number][]) => {
    const data = new Uint8Array(w * h).fill(255);
    for (const [x, y, v] of inks) data[y * w + x] = v;
    return { width: w, height: h, per: 1 as const, data };
  };
  const bar = (x: number, v = 0) => Array.from({ length: 20 }, (_, i): [number, number, number] => [x, 20 + i, v]);
  it("une petite coche ajoutée se voit, et sa place est dite", async () => {
    const tick: [number, number, number][] = [
      [80, 110, 30],
      [81, 111, 30],
      [82, 110, 30],
    ];
    expect(await pageChange(sheet(...bar(10)), sheet(...bar(10), ...tick))).toEqual({
      changed: true,
      where: "en bas à droite",
    });
    expect(await pageChange(sheet(...tick), sheet())).toMatchObject({ changed: true });
  });
  it("le même trait posé un point plus loin ne change rien", async () => {
    expect(await pageChange(sheet(...bar(10)), sheet(...bar(11)))).toEqual({ changed: false, where: "" });
  });
  it("un fond à peine teinté se voit, une poussière non", async () => {
    const tinted = { ...sheet(), data: new Uint8Array(w * h).fill(225) };
    expect((await pageChange(sheet(), tinted))!.changed).toBe(true);
    expect((await pageChange(sheet(), sheet([5, 5, 0])))!.changed).toBe(false);
  });
  it("tailles différentes ou page manquante", async () => {
    expect(await pageChange(sheet(), { ...sheet(), width: h, height: w })).toEqual({ changed: true, where: "" });
    expect(await pageChange(sheet(), undefined)).toBeNull();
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
