import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MOTS_EXPORT, mot } from "@/lib/services/compliance/privacy-export-mots";

/** Valeurs permises par une contrainte de la base (« kind IN ('a', 'b') »). */
const permises = (fichier: string, contrainte: string) => {
  const s = readFileSync(`src/lib/db/schema/${fichier}.ts`, "utf8");
  const bloc = s.slice(s.indexOf(`"${contrainte}"`)).split("`")[1] ?? "";
  const codes = [...(/IN \(([^)]*)\)/.exec(bloc)?.[1] ?? "").matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
  expect(codes.length, contrainte).toBeGreaterThan(1);
  return codes;
};

const CONTRAINTES: [keyof typeof MOTS_EXPORT, string, string][] = [
  ["categorie", "rh", "employee_contracts_category_ck"],
  ["temps", "rh", "employee_contracts_time_measure_ck"],
  ["dpae", "rh", "employee_contracts_dpae_ck"],
  ["partie", "rh", "planning_absences_part_ck"],
  ["demande", "rh", "absence_requests_status_ck"],
  ["compteur", "rh", "leave_adjustments_counter_ck"],
  ["pointage", "rh", "clock_events_kind_ck"],
  ["origine", "rh", "clock_events_source_ck"],
  ["etatPointage", "rh", "clock_events_status_ck"],
  ["retenue", "rh", "payroll_deductions_kind_ck"],
  ["etatRetenue", "rh", "payroll_deductions_status_ck"],
  ["bandeHeures", "rh", "hour_bank_adjustments_kind_ck"],
  ["periode", "rh", "planning_signatures_period_ck"],
  ["registre", "haccp", "register_entries_kind_ck"],
  ["etapeCandidat", "rh", "candidates_stage_ck"],
  ["etatFormation", "rh", "employee_trainings_status_ck"],
  ["entretien", "rh", "employee_reviews_kind_ck"],
  ["etatEntretien", "rh", "employee_reviews_status_ck"],
  ["service", "rh", "staff_meals_service_ck"],
  ["prixRepas", "rh", "staff_meals_pricing_ck"],
  ["disponibilite", "rh", "employee_availabilities_status_ck"],
  ["mutuelle", "rh", "employee_health_coverages_kind_ck"],
  ["indemnite", "rh", "employee_transport_allowances_kind_ck"],
  ["titre", "rh", "employee_transport_passes_kind_ck"],
  ["controleTitre", "rh", "employee_transport_passes_review_ck"],
  ["deposant", "rh", "employee_transport_passes_source_ck"],
  ["motifTitre", "rh", "employee_transport_requests_reason_ck"],
  ["reponseTitre", "rh", "employee_transport_requests_answer_ck"],
  ["signature", "rh", "signature_requests_status_ck"],
];

describe("export RGPD d'un salarié : des mots, pas des codes (C02-332)", () => {
  it.each(CONTRAINTES)("%s : chaque valeur permise en base a ses mots", (quoi, fichier, contrainte) => {
    for (const code of permises(fichier, contrainte)) {
      const m = mot(quoi, code);
      expect(m, code).not.toBe(code);
      expect(m, code).not.toMatch(/_/);
    }
  });

  it("rien n'est inventé ni caché : vide reste vide, un code inconnu reste écrit", () => {
    expect(mot("dispense", null)).toBeNull();
    expect(mot("dispense", "ayant_droit")).toBe("Déjà couvert comme ayant droit (conjoint, parent)");
    expect(mot("documentSigne", "ancien_modele")).toBe("ancien_modele");
    expect(mot("absence", "toString")).toBe("toString");
  });
});
