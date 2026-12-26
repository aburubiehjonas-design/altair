import { describe, expect, it } from "vitest";
import {
  DUERP_DISCLAIMER,
  DUERP_TEMPLATE,
  HAZARDS,
  actionLate,
  duerpState,
  nextToEvaluate,
  riskPriority,
} from "@/lib/compliance/duerp";

describe("DUERP : règles (v0.93)", () => {
  it("évaluation un par un : l'ordre de la page, sans les risques passés, puis plus rien (C06-184)", () => {
    const risks = [{ id: "a" }, { id: "b" }];
    expect(nextToEvaluate(risks, [])?.id).toBe("a");
    expect(nextToEvaluate(risks, ["a"])?.id).toBe("b");
    expect(nextToEvaluate(risks, ["a", "b"])).toBeNull();
    // Le risque enregistré quitte la liste : un risque passé avant lui reste passé.
    expect(nextToEvaluate([{ id: "a" }, { id: "c" }], ["a"])?.id).toBe("c");
    expect(nextToEvaluate([], [])).toBeNull();
  });

  it("priorité = gravité × probabilité, « à évaluer » sans cotation", () => {
    expect(riskPriority(null, 3)).toEqual({ score: null, priority: "a_evaluer" });
    expect(riskPriority(1, 3)).toEqual({ score: 3, priority: "faible" });
    expect(riskPriority(2, 2)).toEqual({ score: 4, priority: "moyenne" });
    expect(riskPriority(2, 4)).toEqual({ score: 8, priority: "moyenne" });
    expect(riskPriority(3, 3)).toEqual({ score: 9, priority: "elevee" });
    expect(riskPriority(4, 4)).toEqual({ score: 16, priority: "elevee" });
  });
  it("état du document : jamais publié, modifié, plus d'un an, à jour", () => {
    expect(duerpState(null, false, "2026-12-23")).toBe("jamais");
    expect(duerpState("2026-12-01", true, "2026-12-23")).toBe("a_publier");
    expect(duerpState("2025-12-23", false, "2026-12-23")).toBe("a_jour");
    expect(duerpState("2025-12-01", false, "2026-12-23")).toBe("a_relire");
  });
  it("action en retard : échéance passée, pas encore faite", () => {
    const a = (actionStatus: string | null, actionDue: string | null) =>
      actionLate({ actionStatus, actionDue }, "2026-12-23");
    expect(a("a_faire", "2026-12-22")).toBe(true);
    expect(a("a_faire", "2026-12-23")).toBe(false);
    expect(a("faite", "2026-12-01")).toBe(false);
    expect(a(null, null)).toBe(false);
  });
  it("modèle : dangers connus, aucune périodicité ni sanction, mention « à valider »", () => {
    const codes = new Set(HAZARDS.map((h) => h.code));
    for (const u of DUERP_TEMPLATE) for (const r of u.risks) expect(codes.has(r.hazard), r.situation).toBe(true);
    expect(DUERP_DISCLAIMER).toMatch(/à valider par un professionnel/);
    const all = JSON.stringify(DUERP_TEMPLATE).toLowerCase();
    expect(all).not.toMatch(/amende|sanction|€|\ban\b|annuel|obligatoire/);
  });
});
