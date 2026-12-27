import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Toutes les pages du stock s'ouvrent sur le même restaurant (C03-316, C03-318). */
const ROOT = "src/app/(app)/stocks";
const pages = (readdirSync(ROOT, { recursive: true }) as string[]).filter((f) => f.endsWith("page.tsx"));

describe("restaurant ouvert par les pages du stock", () => {
  it("aucune page ne prend le premier restaurant de la liste sans passer par restaurantDuStock", () => {
    expect(pages.length).toBeGreaterThan(8);
    const wrong = pages.filter((f) => {
      const src = readFileSync(join(ROOT, f), "utf8");
      return /const est = scope\.establish/.test(src) && !src.includes("restaurantDuStock(");
    });
    expect(wrong).toEqual([]);
  });
});
