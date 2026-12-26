/** v0.264 : règles de paie de chaque code d'absence (export comptable) et postes HCR imposant leur classification. */
import { describe, expect, it } from "vitest";
import { ABSENCE_KINDS, CONTRACT_EXEMPT_ABSENCE_KINDS } from "@/lib/team/planning";
import { GRID_CODES, gridSummary } from "@/lib/team/planning-month-grille";
import { PAY_RULES, payRule } from "@/lib/team/absence-rules";
import { HCR_POSITIONS, hcrPosition } from "@/lib/team/hr";
import { contractSchema } from "@/lib/services/team/team-commun";

describe("codes d'absence de l'export comptable", () => {
  it("chaque type d'absence a un code, une couleur et une règle de paie", () => {
    for (const k of ABSENCE_KINDS) {
      expect(GRID_CODES[k.code], k.code).toBeDefined();
      expect(PAY_RULES[k.code], k.code).toBeTruthy();
    }
    const codes = Object.entries(GRID_CODES)
      .filter(([k]) => k !== "repos_hebdo")
      .map(([, v]) => v.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(GRID_CODES.maladie!.code).toBe("AM");
    expect(GRID_CODES.accident_travail!.code).toBe("AT");
    expect(payRule("inconnu")).toMatch(/gestionnaire de paie/);
  });
  it("les nouveaux codes dispensent du contrat dans la bande d'heures", () => {
    for (const k of ["maladie_pro", "temps_partiel_therapeutique", "conge_naissance_supp", "greve", "mise_a_pied"])
      expect(CONTRACT_EXEMPT_ABSENCE_KINDS.has(k)).toBe(true);
  });
  it("le résumé de l'export liste la règle et le nombre de jours de chaque code présent", () => {
    const cell = (style: string) => ({ text: "", style });
    const s = gridSummary({
      establishment: "E",
      monthLabel: "m",
      status: "",
      generatedAt: "",
      days: [],
      totalHours: "0h",
      groups: [
        {
          name: "Cuisine",
          rows: [
            {
              name: "A",
              contract: "35h",
              hours: "0h",
              workedDays: 0,
              cells: [cell("accident_travail"), cell("accident_travail"), cell("maladie")],
            },
          ],
        },
      ],
    });
    const at = s.rules.find((r) => r.code === "AT")!;
    expect(at.days).toBe(2);
    expect(at.rule).toMatch(/48 h/);
    expect(s.rules.some((r) => r.code === "AM")).toBe(true);
  });
});

describe("postes HCR", () => {
  it("liste du porteur sans poste cadre", () => {
    expect(HCR_POSITIONS).toHaveLength(23);
    expect(HCR_POSITIONS.some((p) => (p.category as string) === "cadre")).toBe(false);
    expect(hcrPosition("Serveur")).toMatchObject({ pole: "Salle", level: "I", step: "2", category: "employe" });
    expect(hcrPosition("Commis de cuisine")).toMatchObject({ pole: "Cuisine", level: "I", step: "2" });
    // CAP cuisine : au minimum niveau II échelon 1 (avenant n° 30, annexe 3).
    expect(hcrPosition("Commis de cuisine diplômé")).toMatchObject({ pole: "Cuisine", level: "II", step: "1" });
    expect(hcrPosition("Sous-chef")).toMatchObject({ level: "IV", step: "1", category: "agent_maitrise" });
  });
  it("un poste de la liste impose sa classification, un poste hors liste garde la saisie", () => {
    const base = { kind: "cdi", startDate: "2026-12-08", hourlyRateGross: "13", weeklyHours: "35" } as const;
    expect(
      contractSchema.parse({ ...base, position: "Chef de rang", level: "V", step: "3", category: "cadre" }),
    ).toMatchObject({ level: "II", step: "1", category: "employe" });
    expect(
      contractSchema.parse({ ...base, position: "Plongeur", level: "I", step: "1", category: "employe" }),
    ).toMatchObject({ level: "I", step: "1" });
  });
});
