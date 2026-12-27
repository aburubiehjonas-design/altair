import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const lire = (f: string) => readFileSync(f, "utf8");

describe("iPhone réglé en grand texte", () => {
  it("dans les registres en cartes, le libellé passe au-dessus de la valeur", () => {
    expect(lire("src/app/(app)/haccp/haccp.css")).toContain(
      "html[data-grand-texte] table[data-cartes] tbody > tr > td[data-label]:not([data-suite])::before",
    );
  });
});
