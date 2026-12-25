import { describe, expect, it } from "vitest";
import { awaitingInput } from "@/lib/finance";
import { supplierNoticeState } from "@/lib/services/purchasing/supplier-payment-notices";

/** Tour 65 (C19-226) : la page ne promet pas un envoi qui ne partira pas, et dit quoi saisir plutôt que d'aligner des vides. */
describe("fournisseurs prévenus : état affiché", () => {
  const ok = { enabled: true, to: "compta@fournisseur.test" };
  it("« Prévenu » seulement si l'envoi est activé et l'adresse connue", () => {
    expect(supplierNoticeState(true, ok).label).toBe("Prévenu");
    expect(supplierNoticeState(false, ok).label).toBe("Envoi éteint");
    expect(supplierNoticeState(true, { ...ok, to: null }).label).toBe("E-mail manquant");
    expect(supplierNoticeState(false, { ...ok, to: null }).label).toBe("E-mail manquant");
  });
  it("un fournisseur exclu reste « Exclu » dans tous les cas", () => {
    for (const on of [true, false])
      for (const to of [ok.to, null]) expect(supplierNoticeState(on, { enabled: false, to }).label).toBe("Exclu");
  });
});

describe("simulations : résultats en attente d'une saisie", () => {
  it("embauche : salaire mensuel, ou taux horaire et heures", () => {
    expect(awaitingInput.hire({})?.keys).toContain("hire_cost");
    expect(awaitingInput.hire({ grossMonthly: " " })).not.toBeNull();
    expect(awaitingInput.hire({ hourlyGross: "12,50" })).not.toBeNull();
    expect(awaitingInput.hire({ hourlyGross: "12,50", weeklyHours: "35" })).toBeNull();
    expect(awaitingInput.hire({ grossMonthly: "2100" })).toBeNull();
  });
  it("les résultats connus sans saisie ne sont jamais retirés", () => {
    expect(awaitingInput.hire({})?.keys).not.toContain("hire_result_before");
    expect(awaitingInput.site({})?.keys).not.toContain("site2_capacity");
    expect(awaitingInput.site({ investmentHt: "350000" })).toBeNull();
  });
});
