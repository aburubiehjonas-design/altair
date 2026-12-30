/** Mutuelle envoyée au comptable (C02-329, C02-330) et part de l'employeur (C02-331). Données fictives. */
import { describe, expect, it } from "vitest";
import { coverageText, employerShareLow, reasonInWords, type Coverage } from "@/lib/team/coverage";
import { diffVariables, type VariableRow } from "@/lib/team/month-close";

const line = (o: Partial<Coverage>): Coverage => ({
  kind: "adhesion",
  dispenseReason: null,
  employeeShare: null,
  startDate: "2026-01-01",
  endDate: null,
  ...o,
});
const may = (...l: Coverage[]) => coverageText(l, "2026-05-01", "2026-05-31", (v) => `${v} €`);
const off = (o: Partial<Coverage>) => line({ kind: "dispense", dispenseReason: "ayant_droit", ...o });
const OFF = "Dispense : Déjà couvert comme ayant droit (conjoint, parent)";

describe("mutuelle du mois pour le comptable", () => {
  it("motif de dispense en clair, jamais en code", () => {
    expect(may(off({}))).toBe(OFF);
    expect(may(line({ employeeShare: "20" }))).toBe("Adhésion, part salarié 20 €");
    expect(may()).toBe("");
  });
  it("changée en cours de mois : les deux périodes, avec leurs dates", () => {
    const both = `${OFF} jusqu'au 15/05 · Adhésion, part salarié 20 € à partir du 16/05`;
    const next = line({ startDate: "2026-05-16", employeeShare: "20" });
    expect(may(off({ endDate: "2026-05-15" }), next)).toBe(both);
    // Dispense jamais arrêtée : elle finit la veille de l'adhésion.
    expect(may(next, off({}))).toBe(both);
  });
  it("ligne jamais arrêtée, remplacée avant le mois ou après : une seule compte", () => {
    expect(may(line({}), off({ startDate: "2026-04-01" }))).toBe(OFF);
    expect(may(line({}), off({ startDate: "2026-06-01" }))).toBe("Adhésion");
    // Deux lignes du même jour : la dernière, comme avant.
    expect(may(line({}), off({}))).toBe(OFF);
  });
  it("dispense finie devant une adhésion jamais arrêtée : l'adhésion reprend, dans le mois comme les suivants", () => {
    const paused = off({ startDate: "2026-04-10", endDate: "2026-05-10" });
    expect(may(line({}), paused)).toBe(`${OFF} jusqu'au 10/05 · Adhésion à partir du 11/05`);
    expect(may(line({}), { ...paused, endDate: "2026-04-30" })).toBe("Adhésion");
    expect(may(line({}), { ...paused, startDate: "2026-05-05" })).toBe(
      `Adhésion jusqu'au 04/05 · ${OFF} à partir du 05/05 jusqu'au 10/05 · Adhésion à partir du 11/05`,
    );
  });
  it("arrêtée dans le mois sans suite", () => {
    expect(may(line({ endDate: "2026-05-10" }))).toBe("Adhésion jusqu'au 10/05");
    expect(may(line({ endDate: "2026-05-31" }))).toBe("Adhésion");
  });
  it("un mois envoyé avec l'ancien code n'est pas « modifié »", () => {
    const row = (mutuelle: string) =>
      [{ employeeId: "a", name: "Eva", values: { mutuelle } }] as unknown as VariableRow[];
    expect(reasonInWords("Dispense (ayant_droit)")).toBe(OFF);
    expect(diffVariables(row("Dispense (ayant_droit)"), row(OFF), true)).toEqual([]);
    expect(diffVariables(row("Dispense (c2s)"), row(OFF), true)).toHaveLength(1);
    expect(diffVariables(row("Adhésion"), row("Adhésion jusqu'au 10/05"), true)).toHaveLength(1);
  });
  it("part de l'employeur sous la moitié", () => {
    expect(employerShareLow({ employerShare: "19.99", employeeShare: "20.0000" })).toBe(true);
    expect(employerShareLow({ employerShare: "20.0000", employeeShare: "20" })).toBe(false);
    expect(employerShareLow({ employerShare: null, employeeShare: "20" })).toBe(false);
  });
});
