import { describe, expect, it } from "vitest";
import { DUERP_DISCLAIMER, DUERP_TEMPLATE, HAZARDS, riskPriority } from "@/lib/compliance/duerp";

describe("DUERP : règles (v0.93)", () => {
  it("priorité = gravité × probabilité, « à évaluer » sans cotation", () => {
    expect(riskPriority(null, 3)).toEqual({ score: null, priority: "a_evaluer" });
    expect(riskPriority(1, 3)).toEqual({ score: 3, priority: "faible" });
    expect(riskPriority(2, 2)).toEqual({ score: 4, priority: "moyenne" });
    expect(riskPriority(2, 4)).toEqual({ score: 8, priority: "moyenne" });
    expect(riskPriority(3, 3)).toEqual({ score: 9, priority: "elevee" });
    expect(riskPriority(4, 4)).toEqual({ score: 16, priority: "elevee" });
  });
  it("modèle : dangers connus, aucune périodicité ni sanction, mention « à valider »", () => {
    const codes = new Set(HAZARDS.map((h) => h.code));
    for (const u of DUERP_TEMPLATE) for (const r of u.risks) expect(codes.has(r.hazard), r.situation).toBe(true);
    expect(DUERP_DISCLAIMER).toMatch(/à valider par un professionnel/);
    const all = JSON.stringify(DUERP_TEMPLATE).toLowerCase();
    expect(all).not.toMatch(/amende|sanction|€|\ban\b|annuel|obligatoire/);
  });
});
