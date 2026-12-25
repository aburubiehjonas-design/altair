import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const lire = (f: string) => readFileSync(f, "utf8");

/** Le comportement au clavier est vérifié au navigateur ; ici, les conditions qui protègent les registres. */
describe("touche « Entrée » au doigt dans le HACCP (appli HACCP, tour 11)", () => {
  const src = lire("src/components/haccp/touche-suivant.tsx");
  it("branchée sur la tablette appairée et sur le compte", () => {
    expect(lire("src/app/(app)/haccp/layout.tsx").match(/<ToucheSuivant \/>/g)).toHaveLength(2);
  });
  it("seulement au doigt, jamais dans une recherche, et après les champs qui gèrent déjà la touche", () => {
    expect(src).toContain('matchMedia("(pointer: coarse)")');
    expect(src).toContain('=== "get") return null');
    expect(src).toContain("e.defaultPrevented) return");
  });
});
