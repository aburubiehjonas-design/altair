import { describe, expect, it } from "vitest";
import { thermoCheck } from "@/lib/haccp/thermometer-check";
import { thermoStatus } from "@/lib/haccp/thermometers";
import { labelDateShort, labelDateTitle, labelDlc } from "@/lib/haccp/kitchen-labels";

describe("thermomètres : eau glacée à 0 °C, tolérance ± 1 °C", () => {
  it("écart et conformité, bornes comprises", () => {
    expect(thermoCheck("0.0")).toEqual({ deviation: "0.0", conform: true });
    expect(thermoCheck("-1.0")).toEqual({ deviation: "-1.0", conform: true });
    expect(thermoCheck("1.0")).toEqual({ deviation: "1.0", conform: true });
    expect(thermoCheck("1.1")).toEqual({ deviation: "1.1", conform: false });
    expect(thermoCheck("-2.5")).toEqual({ deviation: "-2.5", conform: false });
  });
  it("état mensuel : jamais vérifié, à jour, bientôt, en retard, non fiable", () => {
    expect(thermoStatus(null, "2026-12-13").status).toBe("a_verifier");
    expect(thermoStatus({ day: "2026-12-01", conform: true }, "2026-12-13")).toMatchObject({
      status: "a_jour",
      dueOn: "2026-12-31",
      daysLeft: 18,
    });
    expect(thermoStatus({ day: "2026-11-18", conform: true }, "2026-12-13")).toMatchObject({
      status: "bientot",
      daysLeft: 5,
    });
    expect(thermoStatus({ day: "2026-11-12", conform: true }, "2026-12-13")).toMatchObject({
      status: "a_verifier",
      daysLeft: -1,
    });
    expect(thermoStatus({ day: "2026-12-12", conform: false }, "2026-12-13").status).toBe("non_fiable");
  });
});

describe("étiquettes : décongélation et DDM / DLC secondaire", () => {
  it("décongélation : J+n depuis la mise en décongélation, plafonné à la date d'origine", () => {
    expect(labelDlc({ kind: "decongelation", day: "2026-12-13", days: 3 })).toEqual({
      dlc: "2026-12-16",
      days: 3,
      capped: false,
    });
    expect(
      labelDlc({
        kind: "decongelation",
        day: "2026-12-13",
        days: 3,
        originalDlc: "2026-12-14",
        originalDateKind: "dlc",
      }),
    ).toEqual({ dlc: "2026-12-14", days: 3, capped: true });
  });
  it("entamé à DDM : plafonné par la DDM, mais une DDM déjà passée ne plafonne plus", () => {
    expect(
      labelDlc({ kind: "ouverture", day: "2026-12-13", days: 30, originalDlc: "2026-12-20", originalDateKind: "ddm" }),
    ).toMatchObject({ dlc: "2026-12-20", capped: true });
    expect(
      labelDlc({ kind: "ouverture", day: "2026-12-13", days: 10, originalDlc: "2026-12-01", originalDateKind: "ddm" }),
    ).toMatchObject({ dlc: "2026-12-23", capped: false });
  });
  it("mentions distinctes DLC secondaire / DDM", () => {
    expect(labelDateTitle("ouverture", "dlc")).toMatch(/^DLC secondaire/);
    expect(labelDateTitle("ouverture", null)).toMatch(/^DLC secondaire/);
    expect(labelDateTitle("ouverture", "ddm")).toMatch(/de préférence avant/);
    expect(labelDateTitle("decongelation")).toMatch(/Décongelé/);
    expect(labelDateShort("ouverture", "ddm")).toBe("DDM sec.");
    expect(labelDateShort("ouverture", "dlc")).toBe("DLC sec.");
  });
});
