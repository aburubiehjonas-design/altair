import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { myDateField, myQuiet, mySubmit } from "@/components/team/my-space/styles";

/** Tour 70 : chaque écran de « Mon espace » avait son propre bouton d'envoi, et un champ date sortait de sa case sur iPhone. */
const DIR = "src/app/mon-planning";
const files = readdirSync(DIR, { recursive: true, encoding: "utf8" })
  .filter((f) => f.endsWith(".tsx"))
  .map((f) => ({ f, src: readFileSync(join(DIR, f), "utf8") }));

describe("Mon espace : boutons et champs date", () => {
  it("les formulaires prennent le bouton commun, jamais un dessin recopié", () => {
    expect(files.length).toBeGreaterThan(20);
    expect(files.filter(({ src }) => /buttonClass="/.test(src)).map(({ f }) => f)).toEqual([]);
  });

  it("chaque champ date garde la largeur de sa case", () => {
    const bare = files.flatMap(({ f, src }) =>
      [...src.matchAll(/<Input\b(?:[^>]|=>)*?\/>/g)]
        .map((m) => m[0])
        .filter((tag) => /type="date"|\? "date"/.test(tag) && !tag.includes("myDateField"))
        .map(() => f),
    );
    expect(bare).toEqual([]);
  });

  it("les boutons font au moins 44 px et l'intitulé peut passer à la ligne", () => {
    for (const c of [mySubmit, myQuiet]) {
      expect(c).toMatch(/\bmin-h-11\b/);
      expect(c).not.toMatch(/(^| )h-\d/);
    }
    expect(myDateField).toContain("min-w-0");
  });
});
