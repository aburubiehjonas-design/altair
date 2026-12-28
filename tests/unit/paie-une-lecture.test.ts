import { describe, expect, it } from "vitest";
import { computePayrollEstimate, type PayrollDayInput } from "@/lib/finance";

/** Audit 360°, vitesse, tour 105 (C10-129) : estimation de la paie d'un groupe. Données fictives. */
const GROUPE = ["r1", "r2", "r3", "r4", "r5", "r6"];
const jour = (over: Partial<PayrollDayInput>): PayrollDayInput => ({
  establishmentId: "r1",
  employeeId: "eva",
  date: "2026-11-02",
  minutes: 420,
  method: "validated",
  rate: "12",
  rateMethod: "hourly",
  contractWeeklyMinutes: 35 * 60,
  ...over,
});
const estimer = (days: PayrollDayInput[], siblingDays: PayrollDayInput[] = [], ids = GROUPE) =>
  computePayrollEstimate({
    period: { from: "2026-11-01", to: "2026-11-30" },
    establishmentIds: ids,
    days,
    siblingDays,
    companyOf: Object.fromEntries(GROUPE.map((id) => [id, "societe"])),
    versions: ids.map((id) => ({
      establishmentId: id,
      effectiveFrom: "2026-01-01",
      employerChargePct: "40",
      sourceNote: "fictif",
    })),
    payrollCharges: [],
    notes: [],
    withDetail: true,
    isDemo: false,
    now: "2026-11-30T12:00:00.000Z",
  });

describe("estimation de la paie d'un groupe", () => {
  it("une journée d'un autre mois n'est pas relue pour chaque restaurant", () => {
    let lectures = 0;
    const loin = {
      ...jour({}),
      get date() {
        lectures++;
        return "2026-03-02";
      },
    };
    estimer([loin, jour({})]);
    expect(lectures).toBeLessThanOrEqual(2);
  });

  it("au seul planning ici, pointé ailleurs : les heures d'ailleurs comptent dans le seuil de la semaine", () => {
    const ailleurs = ["02", "03", "04", "05", "06"].map((d) =>
      jour({ establishmentId: "r2", date: `2026-11-${d}`, method: "clock" }),
    );
    // 35 h pointées ailleurs, puis 4 h prévues ici le samedi : ces 4 h sont au-delà de 35 h.
    const ici = jour({ date: "2026-11-07", minutes: 240, method: "planning" });
    expect(estimer([ici], ailleurs, ["r1"]).byEstablishment[0]!.overtime.ot10).toBe(240);
    expect(estimer([ici], [], ["r1"]).byEstablishment[0]!.overtime.ot10).toBe(0);
  });

  it("la même journée donnée deux fois n'avance le seuil qu'une fois", () => {
    const semaine = ["02", "03", "04", "05", "06", "07"].map((d) => jour({ date: `2026-11-${d}`, minutes: 400 }));
    const une = estimer(semaine).byEstablishment[0]!.overtime;
    const deux = computePayrollEstimate({
      period: { from: "2026-11-01", to: "2026-11-30" },
      establishmentIds: ["r1"],
      days: semaine,
      contextDays: semaine,
      versions: [],
      payrollCharges: [],
      notes: [],
      withDetail: false,
      isDemo: false,
    }).byEstablishment[0]!.overtime;
    expect(une.ot10).toBe(240);
    expect(une.ot20).toBe(60);
    expect(deux).toEqual(une);
  });
});
