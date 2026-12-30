import { describe, expect, it } from "vitest";
import { avantDePublier, type SemaineAPublier } from "@/lib/team/avant-publier";

const jours = (lundi: number, mois: string) =>
  Array.from({ length: 7 }, (_, i) => `${mois}-${String(lundi + i).padStart(2, "0")}`);
const ligne = (id: string, kind: string | null, diffMinutes: number | null, dates: string[]) => ({
  employee: { id },
  contract: kind ? { kind } : null,
  diffMinutes,
  shifts: dates.map((date, i) => ({ id: `${id}-${i}`, date })),
});
const semaine = (o: Partial<SemaineAPublier>): SemaineAPublier => ({
  days: jours(4, "2027-01"),
  rows: [],
  unassigned: [],
  idleShifts: new Set(),
  ...o,
});
const nom = (id: string) => id;

describe("Avant de publier (tour 228)", () => {
  it("semaine ordinaire : rien à dire", () => {
    expect(avantDePublier(semaine({ rows: [ligne("Inès", "cdi", 0, ["2027-01-05"])] }), nom)).toEqual([]);
  });

  it("dit qui dépasse son contrat, du plus au moins, sans les extras", () => {
    const p = avantDePublier(
      semaine({
        rows: [
          ligne("Inès", "cdi", 60, ["2027-01-05"]),
          ligne("Yanis", "cdi", 300, ["2027-01-05"]),
          ligne("Lou", "extra", 600, ["2027-01-09"]),
          ligne("Maël", "cdi", null, ["2027-01-05"]),
        ],
      }),
      nom,
    );
    expect(p.map((x) => x.cle)).toEqual(["au-dela", "extras"]);
    expect(p[0]!.titre).toBe("2 personnes au-delà du contrat");
    expect(p[0]!.detail).toMatch(/^Yanis \+5h.*, Inès \+1h/);
  });

  it("compte les shifts à pourvoir jour par jour", () => {
    const [p] = avantDePublier(
      semaine({ unassigned: [{ date: "2027-01-09" }, { date: "2027-01-09" }, { date: "2027-01-10" }] }),
      nom,
    );
    expect(p).toMatchObject({ cle: "a-pourvoir", titre: "3 shifts à pourvoir" });
    expect(p!.detail).toMatch(/\(2\).*\(1\)/);
  });

  it("1er mai travaillé : qui, et la journée payée double ; un autre férié ne promet rien", () => {
    const mai = avantDePublier(
      semaine({
        days: ["2027-04-26", "2027-04-27", "2027-04-28", "2027-04-29", "2027-04-30", "2027-05-01", "2027-05-02"],
        rows: [ligne("Inès", "cdi", 0, ["2027-05-01"])],
      }),
      nom,
    );
    expect(mai[0]).toMatchObject({ cle: "ferie" });
    expect(mai[0]!.detail).toBe("Inès (journée payée double)");
    const jourDeLAn = avantDePublier(
      semaine({ days: ["2026-12-31", "2027-01-01"], rows: [ligne("Inès", "cdi", 0, ["2027-01-01"])] }),
      nom,
    );
    expect(jourDeLAn[0]!.detail).toBe("Inès");
  });

  it("un service laissé à une personne absente ne compte pas", () => {
    expect(
      avantDePublier(
        semaine({ rows: [ligne("Inès", "cdi", 120, ["2027-01-05"])], idleShifts: new Set(["Inès-0"]) }),
        nom,
      ),
    ).toEqual([]);
  });

  it("signale une personne prévue sans contrat, et abrège une longue liste", () => {
    const [p] = avantDePublier(
      semaine({ rows: Array.from({ length: 10 }, (_, i) => ligne(`P${i}`, null, null, ["2027-01-05"])) }),
      nom,
    );
    expect(p).toMatchObject({ cle: "sans-contrat", titre: "10 personnes sans contrat cette semaine" });
    expect(p!.detail).toMatch(/P7 et 2 autres$/);
  });
});
