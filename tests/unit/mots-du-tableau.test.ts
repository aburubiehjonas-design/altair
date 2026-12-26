import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lirePage } from "../lire-page";

/** Audit 360°, chantier 17 (Aide), tour 21 : les colonnes difficiles sont expliquées sous le tableau. */
const blocks = globSync("src/app/**/*.tsx").flatMap((file) => {
  const code = readFileSync(file, "utf8");
  // Les titres de colonnes partagés sont dans un autre morceau de la même page.
  const page = lirePage(file);
  return [...code.matchAll(/<MotsDuTableau\s+mots=\{\{([\s\S]*?)\}\}/g)].map((m) => ({
    file,
    code: page.replaceAll(m[0], ""),
    mots: [...m[1]!.matchAll(/(?:"([^"]+)"|([\p{L}]+)):\s*"([^"]+)"/gu)].map((x) => ({
      mot: x[1] ?? x[2]!,
      sens: x[3]!,
    })),
  }));
});

describe("« Comprendre ce tableau »", () => {
  it("est présent sous les tableaux difficiles", () => {
    expect(blocks.length).toBeGreaterThanOrEqual(17);
    expect(blocks.filter((b) => b.mots.length < 2)).toEqual([]);
  });

  it("chaque mot est le titre exact d'une colonne de la page", () => {
    const orphans = blocks.flatMap((b) => {
      const heads = [...b.code.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map((m) => m[1]!);
      return b.mots.filter((x) => !heads.some((h) => h.includes(x.mot))).map((x) => `${b.file} : ${x.mot}`);
    });
    expect(orphans).toEqual([]);
  });

  it("chaque explication est une phrase courte et complète", () => {
    const bad = blocks.flatMap((b) => b.mots).filter((x) => x.sens.length > 200 || !/^[A-ZÀÉÊ].*[.…]$/.test(x.sens));
    expect(bad).toEqual([]);
  });
});
