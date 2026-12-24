import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DIR = "src/app/(app)/plateforme";

describe("Administration ALTAIR : cartes sans marge", () => {
  // `Card` pose déjà `p-4 sm:p-5` : un simple `p-0` perd contre elles, et la marge est doublée au téléphone.
  it("une carte sans marge s'écrit p-0!", () => {
    const fautives = readdirSync(DIR, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".tsx"))
      .filter((f) => /<Card[^>]*className="[^"]*\bp-0(?!!)/.test(readFileSync(join(DIR, f), "utf8")));
    expect(fautives).toEqual([]);
  });
});
