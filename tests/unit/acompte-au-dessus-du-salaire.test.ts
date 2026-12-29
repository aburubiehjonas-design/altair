import { describe, expect, it } from "vitest";
import { contractMonthlyGross, payExceededBy } from "@/lib/team/salary";
import { contractSchema } from "@/lib/services/team/team-commun";

const paie = (
  monthlyGross: string | null,
  hourlyRateGross: string | null = null,
  weeklyHours: string | null = "35.00",
) => ({
  monthlyGross,
  hourlyRateGross,
  weeklyHours,
});
describe("acompte plus élevé que le salaire du mois (C02-309)", () => {
  it("signale 3000 pour 300, pas un acompte égal au salaire", () => {
    expect(payExceededBy("3000", [paie("2000.00")])).toBe("2000.00");
    expect(payExceededBy("2000.00", [paie("2000.00")])).toBeNull();
    expect(payExceededBy("2000.01", [paie("2000.00")])).toBe("2000.00");
  });
  it("lit un contrat au taux horaire, et se tait quand le salaire n'est pas connu", () => {
    expect(contractMonthlyGross(paie(null, "13.0000"))).toBe("1971.67");
    expect(payExceededBy("1980", [paie(null, "13.0000")])).toBe("1971.67");
    expect(payExceededBy("99999", [paie(null, "13.0000", null)])).toBeNull();
    expect(payExceededBy("99999", [])).toBeNull();
    expect(payExceededBy("99999", [paie("0.00")])).toBeNull();
  });
  it("contrat changé dans le mois : compare au plus élevé", () => {
    expect(payExceededBy("2100", [paie("2000.00"), paie("2200.00")])).toBeNull();
    expect(payExceededBy("2300", [paie("2000.00"), paie("2200.00")])).toBe("2200.00");
  });
});

it("une fin d'essai en 2062 est refusée, un essai rallongé par des absences passe (C02-310)", () => {
  const lire = (trialEndDate: string) =>
    contractSchema.safeParse({
      kind: "cdi",
      startDate: "2026-12-01",
      trialEndDate,
      position: "Serveur",
      weeklyHours: "35",
      hourlyRateGross: "13",
    });
  expect(lire("2027-09-30").success).toBe(true);
  expect(lire("2062-01-31").error?.issues).toMatchObject([
    { path: ["trialEndDate"], message: expect.stringMatching(/plus de deux ans/) },
  ]);
});
