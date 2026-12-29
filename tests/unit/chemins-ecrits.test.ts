import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HELP_GUIDES } from "@/lib/help";
import { MODULE_SETTINGS } from "@/lib/shell/module-settings";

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
const MODULES = "Achats|Administratif|Connexions|Équipe|Finance|HACCP|Marketing|Planning|Pointeuse|RH|Réglages|Stocks";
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

  it("aucun texte n'envoie vers une page qui a changé de nom, même sans « › » (C07-259)", () => {
    // Structure et Administration : Réglages › Mes restaurants. Membres : Équipe et accès. Menus : Fiches techniques.
    const anciens =
      /(?:complétez-la|retirez-le|créez vos plats) dans (?:Structure|Membres|Menus)\b|\(Administration[,)]|[Ll]a page Membres|\(Réglages\)\.|Notifications › (?:Résumé|Préférences)/;
    const mauvais = files("src")
      .filter((f) => !f.includes("integrations/registry"))
      .flatMap((f) => {
        const t = readFileSync(f, "utf8")
          .replace(/\/\*[\s\S]*?\*\//g, " ")
          .replace(/(^|\s)\/\/[^\n]*/g, " ");
        const m = anciens.exec(t);
        return m ? [`${f} : ${m[0]}`] : [];
      });
    expect(mauvais).toEqual([]);
  });

  it("la page ouverte porte le nom de la ligne touchée dans Réglages › Modules et dans la recherche (C07-260)", () => {
    const titre = (href: string) => {
      const p = href.split(/[?#]/)[0]!.replace(/^\//, "");
      const t = readFileSync(join("src/app/(app)", p, "page.tsx"), "utf8");
      return [...t.matchAll(/title(?:=|: )"([^"]+)"/g)].map((m) => m[1]!.toLowerCase());
    };
    const lignes = MODULE_SETTINGS.flatMap((c) => c.links.map((l) => ({ href: l.href, label: l.label })));
    const ecarts = [...lignes, { href: "/equipe/emails", label: "Boîte Gmail d'envoi" }].filter(({ href, label }) => {
      const nom = label.split(" : ")[0]!.toLowerCase();
      return !titre(href).some((t) => t.includes(nom) || nom.includes(t));
    });
    expect(ecarts).toEqual([]);
  });

  it("« Ouvrir … » d'un guide des réglages porte le nom de sa page (C07-260)", () => {
    const code = files("src")
      .map((f) => readFileSync(f, "utf8"))
      .join("\n")
      .toLowerCase();
    const inconnus = HELP_GUIDES.filter((g) => g.area === "reglages" && g.href !== "/idees")
      .map((g) => g.open)
      .filter(
        (o) =>
          ![`label: "${o}"`, `title: "${o}"`, `title="${o}"`, `label="${o}"`].some((x) =>
            code.includes(x.toLowerCase()),
          ),
      );
    expect([...new Set(inconnus)]).toEqual([]);
  });
});
