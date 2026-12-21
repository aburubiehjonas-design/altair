import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("audit design tour 1", () => {
  it("la règle CSS des listes courtes (10 lignes) existe pour PhoneMore step={10}", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toContain(`[data-phone-more="closed"][data-step="10"] ul > li:nth-child(n + 11)`);
  });
});
