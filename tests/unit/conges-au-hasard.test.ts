/**
 * Congés payés recalculés en fractions exactes, puis reprise d'un bulletin sur des salariés tirés au hasard (C02-203) :
 * le moteur et le recalcul ne doivent jamais donner un jour d'écart.
 */
import { describe, expect, it } from "vitest";
import { computeCp, payslipBalanceGap, type LeaveAbsence, type LeaveUnit } from "@/lib/team/leave";
import { addDays } from "@/lib/team/planning";

const cdi = (startDate: string, endDate: string | null = null) => ({
  kind: "cdi",
  startDate,
  endDate,
  weeklyHours: "39",
});
const jours = (from: string, to: string, kind: string): LeaveAbsence[] => {
  const out: LeaveAbsence[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push({ date: d, kind, part: "journee" });
  return out;
};

/** Période 2025-2026 en fractions exactes : somme des mois sur 5 × 12 × (31, 30 et 28 jours), arrondie à l'entier supérieur. */
function acquisExacts(unit: LeaveUnit, debut: string, arret: [string, string] | null): string {
  const commun = 31 * 30 * 28;
  let total = 0; // en 1 / (12 × 5 × commun)
  for (let i = 0; i < 12; i++) {
    const an = i >= 7 ? 2026 : 2025,
      mois = ((5 + i) % 12) + 1,
      n = new Date(Date.UTC(an, mois, 0)).getUTCDate();
    let cinquiemes = 0;
    for (let k = 1; k <= n; k++) {
      const d = `${an}-${String(mois).padStart(2, "0")}-${String(k).padStart(2, "0")}`;
      if (d >= debut) cinquiemes += arret && d >= arret[0] && d <= arret[1] ? 4 : 5;
    }
    total += (unit === "ouvres" ? 25 : 30) * cinquiemes * (commun / n);
  }
  return Math.ceil(total / (12 * 5 * commun)).toFixed(2);
}

/** Suite de nombres reproductible. */
const tirage = (graine: number) => () => {
  graine = (graine * 1103515245 + 12345) % 2147483648;
  return graine / 2147483648;
};

describe("congés payés, recalcul exact (C02-203)", () => {
  it("arrêt maladie toute l'année en jours ouvrés : 20 jours, pas 21", () => {
    const r = computeCp({
      contracts: [cdi("2020-01-01")],
      absences: jours("2025-06-01", "2026-05-31", "maladie"),
      adjustments: [],
      unit: "ouvres",
      today: "2026-06-15",
    });
    expect(r.periods.find((p) => p.start === "2025-06-01")).toMatchObject({ acquired: "20.00", rounded: false });
  });

  it("chaque date d'embauche de l'année, avec ou sans arrêt", () => {
    const ecarts: string[] = [];
    for (const unit of ["ouvres", "ouvrables"] as const)
      for (let i = 0; i < 365; i++) {
        const debut = addDays("2025-06-01", i);
        for (const arret of [null, [debut, addDays(debut, 30)], [debut, "2026-05-31"]] as ([string, string] | null)[]) {
          const lu = computeCp({
            contracts: [cdi(debut)],
            absences: arret ? jours(...arret, "maladie") : [],
            adjustments: [],
            unit,
            today: "2026-06-15",
          }).periods[0]!.acquired;
          const exact = acquisExacts(unit, debut, arret);
          if (lu !== exact) ecarts.push(`${unit} ${debut} ${arret} : ${lu} au lieu de ${exact}`);
        }
      }
    expect(ecarts).toEqual([]);
  });

  it("absence non payée d'un à 365 jours : 30 jours tant que 48 semaines sont travaillées, puis selon les semaines (C02-324)", () => {
    const acquis = (kind: string, n: number, unit: LeaveUnit = "ouvrables", debut = "2025-06-01") =>
      computeCp({
        contracts: [cdi("2024-01-01")],
        absences: jours(debut, addDays(debut, n - 1), kind),
        adjustments: [],
        unit,
        today: "2026-06-15",
      }).periods.find((p) => p.start === "2025-06-01")!.acquired;
    for (let n = 1; n <= 365; n++) {
      // Jours travaillés sur 28, fois 2,5 (ou 25/12), à l'entier supérieur : calcul en entiers.
      expect(acquis("sans_solde", n), `${n} jours`).toBe(`${Math.min(30, Math.ceil(((365 - n) * 5) / 56))}.00`);
      expect(acquis("greve", n, "ouvres"), `${n} jours ouvrés`).toBe(
        `${Math.min(25, Math.ceil(((365 - n) * 25) / 336))}.00`,
      );
    }
    // Deux semaines, quel que soit le mois ; l'arrêt maladie garde sa règle (trois mois : 29 jours).
    for (let i = 0; i < 350; i += 7)
      expect(acquis("sans_solde", 14, "ouvrables", addDays("2025-06-01", i))).toBe("30.00");
    expect(acquis("maladie", 92)).toBe("29.00");
  });
  it("reprise d'un bulletin : les compteurs donnent exactement les soldes tapés", () => {
    const h = tirage(20261226);
    const entre = (a: number, b: number) => a + Math.floor(h() * (b - a + 1));
    const ecarts: string[] = [];
    for (let n = 0; n < 400; n++) {
      const debut = addDays("2022-01-01", entre(0, 1500));
      const absences = Array.from({ length: entre(0, 6) }, () => {
        const d = addDays("2022-01-01", entre(0, 1800));
        return jours(d, addDays(d, entre(0, 20)), ["conge_paye", "conge_paye", "maladie", "sans_solde"][entre(0, 3)]!);
      })
        .flat()
        .filter((a, i, l) => l.findIndex((b) => b.date === a.date) === i);
      const an = entre(2025, 2026),
        mois = entre(1, an === 2026 ? 11 : 12);
      const input = {
        contracts: [cdi(debut)],
        absences,
        adjustments: [],
        unit: (["ouvres", "ouvrables"] as const)[entre(0, 1)]!,
        today: "2026-12-26",
      };
      const balancePrev = (entre(0, 3000) / 100).toFixed(2),
        balanceCur = (entre(-300, 3000) / 100).toFixed(2);
      const gap = payslipBalanceGap({
        ...input,
        month: `${an}-${String(mois).padStart(2, "0")}`,
        balancePrev,
        balanceCur,
      });
      if (!gap) continue;
      const periode = computeCp({
        ...input,
        absences: absences.filter((a) => a.date <= gap.date),
        adjustments: [
          { date: gap.date, counter: "cp_n1", amount: gap.prev },
          { date: gap.date, counter: "cp_n", amount: gap.cur },
        ],
        today: addDays(gap.date, 1),
      }).periods.find((p) => p.start <= gap.date && p.end >= gap.date)!;
      const lu = [
        (Number(periode.availablePrev) - Number(periode.takenFromPrev)).toFixed(2),
        (Number(periode.acquired) - Number(periode.takenFromCur)).toFixed(2),
      ];
      if (lu[0] !== balancePrev || lu[1] !== balanceCur)
        ecarts.push(`tirage ${n}, bulletin ${gap.date} : ${lu} au lieu de ${balancePrev},${balanceCur}`);
    }
    expect(ecarts).toEqual([]);
  });
});
