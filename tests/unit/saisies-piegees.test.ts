/**
 * Audit des bugs du 20/12 : un montant mal tapé (« abc ») ne doit jamais lever d'erreur serveur.
 * Zod 4 passe tous les contrôles d'une chaîne, même après un format refusé : le contrôle suivant qui crée un Decimal
 * levait « DecimalError » au lieu d'un message (Contenance du produit, Flux prévu de trésorerie).
 */
import { describe, expect, it } from "vitest";
import { productSchema } from "@/lib/services/purchasing/products-commun";
import { planSchema } from "@/lib/services/finance/bank-tresorerie";
import { saleState } from "@/app/(app)/finance/factures/clients/state";

const EST = "11111111-1111-4111-8111-111111111111";

describe("saisies piégées : message d'erreur, pas d'exception", () => {
  for (const bad of ["abc", "<b>1</b>", "1,2,3", "😀", "-5"]) {
    it(`contenance du conditionnement « ${bad} »`, () => {
      const r = productSchema.safeParse({ name: "Farine", unit: "kg", category: "food", packSize: bad });
      expect(r.success).toBe(false);
    });
    it(`montant d'un flux prévu « ${bad} »`, () => {
      const r = planSchema.safeParse({
        establishmentId: EST,
        label: "Loyer",
        category: "loyer",
        direction: "out",
        amount: bad,
        startDate: "2026-12-01",
        recurrence: "monthly",
      });
      expect(r.success).toBe(false);
      if (!r.success) expect(r.error.issues.some((i) => i.path[0] === "amount")).toBe(true);
    });
  }
  it("une contenance juste passe toujours", () => {
    const r = productSchema.safeParse({ name: "Farine", unit: "kg", category: "food", packSize: "25" });
    expect(r.error?.issues.filter((i) => i.path[0] === "packSize") ?? []).toEqual([]);
  });
});

describe("flux prévu : la catégorie suit le sens (C19-190)", () => {
  const flux = (direction: string, category: string) =>
    planSchema.safeParse({
      establishmentId: EST,
      label: "Loyer",
      category,
      direction,
      amount: "3500",
      startDate: "2026-12-05",
      recurrence: "monthly",
      endDate: "",
    }).success;
  it("un loyer ne se range pas dans les encaissements", () => {
    expect(flux("out", "ventes_cb")).toBe(false);
    expect(flux("in", "loyer")).toBe(false);
    expect(flux("out", "loyer")).toBe(true);
    expect(flux("in", "apport")).toBe(true);
    expect(flux("out", "virement_interne")).toBe(true);
    expect(flux("in", "virement_interne")).toBe(true);
  });
});

describe("factures clients : « en retard » au jour de Paris", () => {
  it("échéance du jour : pas en retard le jour même", () => {
    expect(saleState({ paymentStatus: "unpaid", dueDate: "2026-12-20", raw: {} }, "2026-12-20")).toBe("a_encaisser");
  });
  it("avoir client : une somme à rendre, jamais « en retard » ; annulée : aucun geste (C19-188)", () => {
    const late = { paymentStatus: "unpaid", dueDate: "2026-12-01" };
    expect(saleState({ ...late, amount: "-50.00", raw: {} }, "2026-12-20")).toBe("a_rendre");
    expect(saleState({ ...late, amount: "50.00", raw: {} }, "2026-12-20")).toBe("en_retard");
    expect(saleState({ ...late, amount: "50.00", raw: { status: "cancelled", draft: true } })).toBe("annulee");
  });
});
