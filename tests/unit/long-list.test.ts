import { describe, expect, it } from "vitest";
import { LONG_LIST_STEP, longListShown } from "@/components/ui/long-list";

describe("Longue liste de réglages (audit 360° C07-015)", () => {
  const noms = Array.from({ length: 60 }, (_, i) => `Restaurant ${i + 1} Évry`);

  it("montre les vingt premières lignes, puis toutes à la demande", () => {
    expect(longListShown(noms, "", false).size).toBe(LONG_LIST_STEP);
    expect(longListShown(noms, "", true).size).toBe(60);
  });

  it("cherche dans toutes les lignes, même celles qui ne sont pas encore affichées, sans accent ni majuscule", () => {
    expect([...longListShown(noms, "restaurant 57", false)]).toEqual([56]);
    expect(longListShown(noms, "EVRY", false).size).toBe(60);
    expect(longListShown(noms, "Lyon", false).size).toBe(0);
  });
});
