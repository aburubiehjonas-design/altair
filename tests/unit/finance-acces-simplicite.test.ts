import { describe, expect, it } from "vitest";
import { hasPermission } from "@/lib/auth/permissions";
import { financeSection } from "@/app/(app)/finance/finance-nav";

// Audit Finance du 18/12, lot 3 « Accès et simplicité » (v0.601) : FI-03 et FI-10.
describe("FI-03 : la comptabilité officielle a son propre droit", () => {
  it("propriétaire, direction, comptable et contrôleur la lisent ; Responsable et Lecture seule non", () => {
    for (const r of ["owner", "admin", "director", "accountant", "controller"] as const)
      expect(hasPermission(r, "accounting.view")).toBe(true);
    for (const r of ["manager", "viewer", "staff", "rh", "purchasing"] as const) {
      expect(hasPermission(r, "accounting.view")).toBe(false);
    }
    expect(hasPermission("manager", "finance.view")).toBe(true);
  });
});

describe("FI-10 : deux résultats en tête, le reste en détail", () => {
  const labels = (path: string, acc: boolean) => financeSection(path, acc)?.map((t) => t.label) ?? null;
  it("Mon argent : Chiffres du comptable seulement avec le droit, Détail au bout", () => {
    expect(labels("/finance/mon-argent", true)).toEqual([
      "Mon argent",
      "Chiffres du comptable",
      "Écritures",
      "Exports",
      "Détail",
    ]);
    expect(labels("/finance/mon-argent", false)).toEqual(["Mon argent", "Détail"]);
    expect(labels("/finance/comptable/ecritures", true)).toContain("Écritures");
  });
  it("le détail garde son retour vers Mon argent", () => {
    expect(labels("/finance/benefice", false)).toEqual([
      "Mon argent",
      "Bénéfice",
      "Résultat",
      "Masse salariale",
      "Commissions et redevances",
    ]);
    expect(labels("/finance/resultat", false)?.[0]).toBe("Mon argent");
  });
});
