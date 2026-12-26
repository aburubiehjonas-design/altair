import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Changer de restaurant dans l'en-tête ne recharge pas la page : un formulaire qui range le restaurant dans un `useState`
 * gardait l'ancien et s'enregistrait pour lui (demande d'avoir, audit 360°, C11-087).
 */
const RANGE =
  /useState(?:<[^>]*>)?\((?:[^()]|\([^()]*\))*?(?:default|defaults\.|initial|current|selected)\w*stablishment(?:Id)?\b/i;
const SUIT = /useChanged\([^)]*(?:stablishment\w*|page|first|selected)\)/;

describe("Un formulaire suit le restaurant de l'en-tête", () => {
  const fichiers = readdirSync("src", { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => join("src", f));
  /** Liste « Restaurant » tenue par React. */
  const LISTE = /<[Ss]elect\b[^>]*name="establishmentId"[^>]*\svalue=\{/;
  const ranges = fichiers.filter((f) => [RANGE, LISTE].some((x) => x.test(readFileSync(f, "utf8"))));

  it("le contrôle voit les formulaires concernés", () => {
    expect(ranges.some((f) => f.endsWith("avoirs/avoir-etat.ts"))).toBe(true);
    expect(ranges.some((f) => f.endsWith("import-form.tsx"))).toBe(true);
    expect(ranges.some((f) => f.endsWith("establishment-post.tsx"))).toBe(true);
  });
  it("chacun reprend le restaurant de la page quand il change", () => {
    expect(ranges.filter((f) => !SUIT.test(readFileSync(f, "utf8")))).toEqual([]);
  });
});
