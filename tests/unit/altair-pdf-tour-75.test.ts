/** Tour 75 : pages écrites comme on les dit. */
import { describe, expect, it } from "vitest";
import { parsePageRanges } from "@/lib/pdf-engine/parse";

const read = (s: string, total = 10) => {
  const r = parsePageRanges(s, total);
  return "error" in r ? r.error : r.pages.join(",");
};

describe("pages d'un document", () => {
  it.each([
    ["1à3", "1,2,3"],
    ["p.5", "5"],
    ["p5-p7", "5,6,7"],
    ["pages 2 et 4", "2,4"],
    ["1..3", "1,2,3"],
    ["1 … 3, 8", "1,2,3,8"],
    ["les 2 premières", "1,2"],
    ["les 3 dernières", "8,9,10"],
    ["la 2e et la 4ème", "2,4"],
    ["1ère page", "1"],
    ["toutes sauf la 4 et la 6", "1,2,3,5,7,8,9,10"],
    ["1-5 sauf 2-3", "1,4,5"],
    ["sauf la dernière", "1,2,3,4,5,6,7,8,9"],
    ["de la 3 jusqu'à la fin", "3,4,5,6,7,8,9,10"],
    ["3 au 5", "3,4,5"],
    ["8-fin", "8,9,10"],
    ["impaires", "1,3,5,7,9"],
  ])("« %s »", (s, pages) => expect(read(s)).toBe(pages));

  it("refus lisibles", () => {
    expect(read("sauf")).toContain("une seule exception");
    expect(read("1-3 sauf 2 sauf 3")).toContain("une seule exception");
    expect(read("2 sauf 2")).toBe("Aucune page choisie.");
    expect(read("12")).toContain("n'existe pas");
    expect(read("bonjour")).toContain("n'est pas une page");
  });
});
