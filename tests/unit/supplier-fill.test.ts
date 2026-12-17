import { describe, expect, it } from "vitest";
import { planSupplierFill } from "@/lib/purchasing/supplier-fill";

const found = {
  name: "Metro France",
  siret: "39931527900022",
  vatNumber: "FR12399315279",
  addressLine: "5 Rue des Grands Prés",
  postalCode: "92000",
  city: "Nanterre",
};

describe("planSupplierFill", () => {
  it("remplit tous les champs vides", () => {
    const p = planSupplierFill({}, found);
    expect(p.fill.map((c) => c.key)).toEqual(["name", "siret", "vatNumber", "addressLine", "postalCode", "city"]);
    expect(p.conflicts).toEqual([]);
  });

  it("n'écrase jamais une saisie : elle est proposée", () => {
    const p = planSupplierFill({ name: "Metro Paris Nation", city: "Paris" }, found);
    expect(p.conflicts.map((c) => [c.key, c.current, c.proposed])).toEqual([
      ["name", "Metro Paris Nation", "Metro France"],
      ["city", "Paris", "Nanterre"],
    ]);
    expect(p.fill.map((c) => c.key)).toEqual(["siret", "vatNumber", "addressLine", "postalCode"]);
  });

  it("ignore casse, accents, espaces et ponctuation du SIRET", () => {
    const p = planSupplierFill(
      { name: "METRO  france", siret: "399 315 279 00022", addressLine: "5 rue des grands pres", city: "NANTERRE" },
      found,
    );
    expect(p.conflicts).toEqual([]);
    expect(p.fill.map((c) => c.key)).toEqual(["vatNumber", "postalCode"]);
  });

  it("ne propose rien quand l'annuaire n'a pas la donnée", () => {
    const p = planSupplierFill({ addressLine: "12 rue X" }, { ...found, addressLine: null, vatNumber: "" });
    expect(p.fill.concat(p.conflicts).some((c) => c.key === "addressLine" || c.key === "vatNumber")).toBe(false);
  });
});
