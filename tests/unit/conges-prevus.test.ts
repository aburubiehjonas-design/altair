import { describe, expect, it } from "vitest";
import { cpForecast } from "@/lib/team/leave";
import { debutDe, leaveRequestAdvice, soldeAuDepart } from "@/lib/team/leave-holidays";

const cdi = { kind: "cdi", startDate: "2026-11-01", endDate: null as string | null, weeklyHours: "35" };
const base = { contracts: [cdi], absences: [], adjustments: [], unit: "ouvrables" as const, today: "2027-01-10" };
const au = (month: string, x: Partial<Parameters<typeof cpForecast>[0]> = {}) =>
  cpForecast({ ...base, ...x }).find((f) => f.month === month)?.projected;

describe("solde de congés prévu pour une demande faite longtemps avant (tour 238)", () => {
  it("chaque mois fini ajoute ses jours, la période close s'arrondit au 1er juin", () => {
    expect(au("2027-02")).toBe("7.50");
    expect(au("2027-04")).toBe("12.50");
    expect(au("2027-06")).toBe("18.00"); // 17,5 arrondi au jour supérieur
    expect(au("2027-08")).toBe("23.00");
    expect(cpForecast(base)).toHaveLength(13);
  });
  it("les congés déjà posés sont retirés, avant comme après", () => {
    const absences = ["2027-07-05", "2027-09-06"].map((date) => ({ date, kind: "conge_paye", part: "journee" }));
    expect(au("2027-08", { absences })).toBe("21.00");
  });
  it("un contrat qui finit arrête la prévision, un extra n'en a pas", () => {
    const f = cpForecast({ ...base, contracts: [{ ...cdi, endDate: "2027-03-31" }] });
    expect(f.map((x) => x.month)).toEqual(["2027-02", "2027-03"]);
    expect(cpForecast({ ...base, contracts: [{ ...cdi, kind: "extra" }] })).toEqual([]);
  });
  it("la demande se compare au solde de son mois", () => {
    const now = { half: 10, text: "5 j", waiting: 0 };
    const forecast = [{ month: "2027-08", half: 46, text: "23 j", quand: "début août" }];
    const ete = { part: "journee", startDate: "2027-08-02", endDate: "2027-08-14" };
    expect(leaveRequestAdvice(ete, "ouvrables", now)).toContain("solde d'aujourd'hui");
    expect(leaveRequestAdvice(ete, "ouvrables", soldeAuDepart(ete.startDate, now, forecast))).toBeNull();
    const trop = { ...ete, endDate: "2027-08-31" };
    expect(leaveRequestAdvice(trop, "ouvrables", soldeAuDepart(trop.startDate, now, forecast))).toContain(
      "solde prévu début août, congés déjà posés déduits (23 j)",
    );
    expect(soldeAuDepart("2027-01-20", now, forecast)).toBe(now);
    expect(soldeAuDepart("2027-08-02", null, forecast)).toBeNull();
  });
  it("l'année est écrite quand elle change", () => {
    expect(debutDe("2027-08", "2027-01-10")).toBe("début août");
    expect(debutDe("2028-01", "2027-01-10")).toBe("début janvier 2028");
  });
});
