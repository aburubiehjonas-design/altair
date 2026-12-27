import { describe, expect, it } from "vitest";
import { VARIABLE_FIELDS, compareWithPrevious, type VariableRow } from "@/lib/team/month-close";

const blank = () => Object.fromEntries(VARIABLE_FIELDS.map((f) => [f.key, ""])) as VariableRow["values"];
const row = (id: string, name: string, v: Partial<VariableRow["values"]>): VariableRow => ({
  employeeId: id,
  name,
  team: "Salle",
  values: { ...blank(), ...v },
});
const E = "00000000-0000-4000-8000-000000000001";

describe("fin de mois : comparaison avec le mois précédent (lot 3)", () => {
  it("mois précédent jamais envoyé : une information, rien d'autre", () => {
    const c = compareWithPrevious(E, "2026-12", "2026-11", null, [row("a", "Lina", { heures: "151,67" })], true);
    expect(c.map((x) => [x.key, x.severity])).toEqual([["mois-precedent-absent", "bleu"]]);
    expect(c[0]!.detail).toContain("novembre 2026");
    expect(compareWithPrevious(E, "2026-12", "2026-11", null, [], true)).toEqual([]);
  });

  it("transport ou mutuelle du mois dernier disparus : orange, avec la valeur du mois dernier", () => {
    const prev = [row("a", "Lina", { transport: "Navigo mois 45,40 €", mutuelle: "Adhésion" })];
    const now = [row("a", "Lina", { mutuelle: "Adhésion" })];
    const [c] = compareWithPrevious(E, "2026-12", "2026-11", prev, now, true);
    expect(c).toMatchObject({ key: "variable-disparue", severity: "orange" });
    expect(c!.detail).toBe("Lina : transport (employeur) (le mois dernier : Navigo mois 45,40 €)");
  });

  it("sans droit aux données sensibles : aucun montant comparé ni cité", () => {
    const prev = [row("a", "Lina", { transport: "Navigo mois 45,40 €", saisie: "120,00 €" })];
    expect(compareWithPrevious(E, "2026-12", "2026-11", prev, [row("a", "Lina", {})], false)).toEqual([]);
  });

  it("salarié sans ligne ce mois-ci : orange, sauf s'il est sorti", () => {
    const prev = [row("a", "Lina", { heures: "100,00" }), row("b", "Tom", { mouvement: "Sortie le 30/11" })];
    const c = compareWithPrevious(E, "2026-12", "2026-11", prev, [], true);
    expect(c.map((x) => x.key)).toEqual(["salarie-disparu"]);
    expect(c[0]!.detail).toContain("Lina");
    expect(c[0]!.detail).not.toContain("Tom");
  });

  it("heures : écart d'au moins 40 % et 20 h seulement", () => {
    const prev = [row("a", "Lina", { heures: "151,67" }), row("b", "Tom", { heures: "40,00" })];
    const now = [row("a", "Lina", { heures: "80,00" }), row("b", "Tom", { heures: "25,00" })];
    const c = compareWithPrevious(E, "2026-12", "2026-11", prev, now, true);
    expect(c.map((x) => [x.key, x.severity])).toEqual([["heures-ecart", "bleu"]]);
    expect(c[0]!.detail).toBe("Lina (151,67 h → 80,00 h)");
    expect(c[0]!.href).toContain("m=2026-12");
  });

  it("salarié qui sort ce mois-ci : pas d'alerte de variable disparue", () => {
    const prev = [row("a", "Lina", { transport: "Navigo mois 45,40 €" })];
    const now = [row("a", "Lina", { mouvement: "Sortie le 05/12", heures: "20,00" })];
    expect(compareWithPrevious(E, "2026-12", "2026-11", prev, now, true)).toEqual([]);
  });
});
