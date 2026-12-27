import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Appli HACCP, tour 133 : ce que l'aide et la connexion montrent dans une appli des stores.
const lire = (f: string) => readFileSync(f, "utf8");

describe("aide et connexion dans une appli des stores", () => {
  it("l'aide ne garde que les modules ouverts dans l'appli, et ne conseille pas une loupe absente", () => {
    const page = lire("src/app/(app)/aide/page.tsx");
    expect(page).toContain("!app || storeAppAllows(app, c.href)");
    expect(page).toContain("search={search && !app}");
  });
  it("le logo de la connexion n'ouvre pas le site, qui n'est pas dans l'appli", () => {
    expect(lire("src/app/inscription/shell.tsx")).toMatch(
      /\{app \? \(\s*<div[^>]*>\{logo\}<\/div>\s*\) : \(\s*<Link href="\/decouvrir"/,
    );
  });
});
