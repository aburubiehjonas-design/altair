import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * « Réglages › Accès » n'existe plus : la page s'appelle « Équipe et accès » (C11-180). Un chemin écrit en toutes lettres
 * dans un texte ne casse aucun lien quand une page change de nom, donc personne ne le voit. Ici, ce qui suit « › » doit être
 * le nom d'un onglet ou d'une page (`label`, `title`), dès qu'il commence par une majuscule. Les commentaires et l'archive des versions ne sont pas lus.
 */
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? files(join(dir, e.name))
      : /\.tsx?$/.test(e.name) && e.name !== "archive.ts"
        ? [join(dir, e.name)]
        : [],
  );
const MODULES = "Achats|Administratif|Équipe|Finance|HACCP|Marketing|Planning|Pointeuse|RH|Réglages|Stocks";
/** Le téléphone lui-même (« Android, Réglages › Sécurité »), pas ALTAIR. */
const HORS_ALTAIR = /(?:Android|iPhone|iPad)[^.]{0,30}$/;

describe("chemins écrits dans les textes", () => {
  it("chaque « Module › Page » porte le nom d'une page ou d'un onglet qui existe", () => {
    const code = files("src").map((f) => ({
      f,
      t: readFileSync(f, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|\s)\/\/[^\n]*/g, " ")
        .replace(/&apos;/g, "'")
        .replace(/\s+/g, " "),
    }));
    const noms = new Set<string>();
    for (const { t } of code)
      for (const m of t.matchAll(/\b(?:label|title|name)(?:=|: ?)"([^"]{2,60})"/g))
        noms.add(m[1]!.replace(/ \(.*\)$/, "").toLowerCase());
    const mauvais: string[] = [];
    for (const { f, t } of code)
      for (const m of t.matchAll(new RegExp(`(?:^|[^\\p{L}])(?:${MODULES}) › (\\p{Lu}[\\p{L}' -]{1,60})`, "gu"))) {
        if (HORS_ALTAIR.test(t.slice(0, m.index + 1))) continue;
        const mots = m[1]!.trim().toLowerCase().split(" ");
        if (!mots.some((_, i) => noms.has(mots.slice(0, i + 1).join(" ")))) mauvais.push(`${f} : ${m[0].trim()}`);
      }
    expect(mauvais).toEqual([]);
    // Ces modules ne sont pas dans le menu : la trésorerie est dans Finance, l'administration s'appelle Réglages, Ventes n'a pas d'entrée.
    const retires = code
      .filter(({ t }) => /(?:Banque|Administration|Clientèle|Ventes) › \p{Lu}/u.test(t))
      .map(({ f }) => f);
    expect(retires).toEqual([]);
  });
});
