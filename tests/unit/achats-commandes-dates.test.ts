import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { nextPreparation } from "@/lib/purchasing/order-day";

// Audit 360° Achats, tour 41.
const read = (p: string) => readFileSync(`src/app/(app)/achats/commandes/${p}`, "utf8");

describe("commandes récurrentes : prochaine préparation (C03-258)", () => {
  // Samedi 26 décembre 2026.
  const today = "2026-12-26";
  it("le prochain jour coché, aujourd'hui compris tant que rien n'est préparé", () => {
    expect(nextPreparation([1], "2026-12-21", today)).toBe("2026-12-28");
    expect(nextPreparation([1, 6], "2026-12-21", today)).toBe("2026-12-26");
    expect(nextPreparation([1, 6], null, today)).toBe("2026-12-26");
  });
  it("déjà préparée aujourd'hui : la fois suivante, même si c'est dans sept jours", () => {
    expect(nextPreparation([1, 6], today, today)).toBe("2026-12-28");
    expect(nextPreparation([6], today, today)).toBe("2027-01-02");
  });
  it("aucun jour coché : rien n'est promis", () => {
    expect(nextPreparation([], null, today)).toBeNull();
  });
});

describe("liste des commandes : dates (C03-257)", () => {
  it("un brouillon à la date passée le dit, et le jour attendu se lit au téléphone", () => {
    expect(read("page.tsx")).toContain('o.expectedDate < today ? "Date passée :" : "Pour le"');
    expect(read("order-history.tsx")).toContain("data-order-when");
  });
});
