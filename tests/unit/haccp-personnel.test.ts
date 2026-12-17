import { describe, expect, it } from "vitest";
import {
  HYGIENE_RULES,
  HYGIENE_RULES_VERSION,
  HYGIENE_TRAINING_SOURCE,
  HYGIENE_TRAINING_VALIDITY_NOTE,
  hygieneRulesText,
  hygieneTrainingState,
  personnelHint,
  personnelStatus,
  renewalDate,
  type StaffRow,
} from "@/lib/haccp/personnel";

const TODAY = "2026-12-13";
const row = (id: string, o: Partial<StaffRow> = {}): StaffRow => ({
  employeeId: id,
  name: `P ${id}`,
  team: "Cuisine",
  training: null,
  signedAt: null,
  signedVersion: null,
  ...o,
});
const trained = (validUntil: string | null = null, hasFile = true) => ({
  id: "t",
  title: "Formation",
  doneOn: "2025-01-10",
  validUntil,
  hasFile,
});

describe("formation hygiène : aucune durée légale inventée", () => {
  it("le texte dit « à faire valider » et ne fixe aucune validité", () => {
    expect(HYGIENE_TRAINING_SOURCE).toContain("à faire valider");
    expect(HYGIENE_TRAINING_VALIDITY_NOTE).toContain("aucune durée de validité");
  });
  it("rappel : choix du restaurant, aucun par défaut", () => {
    expect(renewalDate("2026-01-31", 0)).toBeNull();
    expect(renewalDate("2024-02-29", 5)).toBe("2029-02-28");
    expect(hygieneTrainingState(null, TODAY)).toBe("a_jour");
    expect(hygieneTrainingState("2027-01-20", TODAY)).toBe("a_renouveler");
    expect(hygieneTrainingState("2026-12-01", TODAY)).toBe("rappel_depasse");
    expect(hygieneTrainingState("2028-01-01", TODAY)).toBe("a_jour");
  });
});

describe("statut du personnel d'un établissement", () => {
  it("rouge sans personne formée, ou sans salarié", () => {
    expect(personnelStatus([], TODAY).tone).toBe("danger");
    const s = personnelStatus([row("a"), row("b")], TODAY);
    expect(s).toMatchObject({ tone: "danger", missingTraining: true, trained: 0, staff: 2 });
    expect(personnelHint(s)).toBe("Personne n'est formé à l'hygiène");
  });
  it("orange : signatures à faire, attestation manquante, rappel dépassé", () => {
    const s = personnelStatus(
      [row("a", { training: trained(null, false) }), row("b", { signedVersion: "ancienne", signedAt: new Date() })],
      TODAY,
    );
    expect(s.tone).toBe("warning");
    expect(s.withoutProof).toBe(1);
    expect(s.toSign).toEqual([
      { employeeId: "a", name: "P a", resign: false },
      { employeeId: "b", name: "P b", resign: true },
    ]);
    const r = personnelStatus(
      [row("a", { training: trained("2026-11-30"), signedVersion: HYGIENE_RULES_VERSION })],
      TODAY,
    );
    expect(r.renewals).toEqual([{ employeeId: "a", name: "P a", validUntil: "2026-11-30", state: "rappel_depasse" }]);
    expect(personnelHint(r)).toBe("Recyclage à prévoir");
  });
  it("vert : une personne formée avec attestation, tout le monde a signé la version en cours", () => {
    const s = personnelStatus(
      [
        row("a", { training: trained(), signedVersion: HYGIENE_RULES_VERSION }),
        row("b", { signedVersion: HYGIENE_RULES_VERSION }),
      ],
      TODAY,
    );
    expect(s).toMatchObject({ tone: "success", trained: 1, signed: 2, toSign: [] });
  });
});

describe("règles d'hygiène", () => {
  it("tenue et lavage des mains en font partie ; le texte signé est numéroté", () => {
    expect(HYGIENE_RULES.some((r) => /tenue/i.test(r.title))).toBe(true);
    expect(HYGIENE_RULES.some((r) => /lavage des mains/i.test(r.title))).toBe(true);
    const t = hygieneRulesText();
    expect(t.split("\n")).toHaveLength(HYGIENE_RULES.length);
    expect(t.startsWith("1. ")).toBe(true);
  });
});
