import { describe, expect, it } from "vitest";
import { pageDemandee } from "@/lib/format/pagination";

describe("pageDemandee", () => {
  it.each([
    [undefined, 120, { page: 1, pages: 3, debut: 0 }],
    ["2", 120, { page: 2, pages: 3, debut: 50 }],
    ["99", 120, { page: 3, pages: 3, debut: 100 }],
    ["-4", 120, { page: 1, pages: 3, debut: 0 }],
    ["abc", 120, { page: 1, pages: 3, debut: 0 }],
    [["2", "3"], 120, { page: 2, pages: 3, debut: 50 }],
    ["2", 0, { page: 1, pages: 1, debut: 0 }],
  ])("%j sur %i lignes", (p, total, attendu) => {
    expect(pageDemandee(p, total, 50)).toEqual(attendu);
  });
});
