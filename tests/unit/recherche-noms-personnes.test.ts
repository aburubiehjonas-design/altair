import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HELP_GUIDES, helpGroup, searchHelp } from "@/lib/help";
import { onlyNames } from "@/lib/help/prenoms";

describe("recherche d'une personne (C08-199)", () => {
  it("un nom que personne ne porte n'affiche pas trois guides sans rapport", () => {
    for (const q of ["martin", "Camille", "Léa", "Raphaël", "Karim", "camille martin"])
      expect(helpGroup(q, HELP_GUIDES), q).toBeNull();
    // Le nom vient d'un exemple caché dans les guides : la page Aide, elle, le lit toujours.
    expect(searchHelp("martin", HELP_GUIDES).guides.length).toBeGreaterThan(0);
  });

  it("un nom avec une question, ou un nom qui est aussi un mot, garde ses guides", () => {
    for (const q of ["planning martin", "noel", "marchand"]) expect(helpGroup(q, HELP_GUIDES), q).not.toBeNull();
    expect(["petit", "rose", "planning martin", ""].map(onlyNames)).toEqual([false, false, false, false]);
  });
});

describe("mise en place et tâches de sécurité (C08-200)", () => {
  it("un produit rappelé passe devant la carte de mise en place", () => {
    const home = readFileSync("src/app/(app)/packs-home.tsx", "utf8");
    expect(home).toContain("const setupOnTop = setupFirst && !todo.tasks.some((t) => t.first);");
    expect(home).toContain("{!setupOnTop && setup && <div");
  });
});
