import { describe, expect, it } from "vitest";
import {
  analyseCooling,
  formatMinutes,
  nextCheckAt,
  validateCoolingSettings,
  type CurvePoint,
} from "@/lib/haccp/cooling";
import { coolingCurveText, dangerExitText, kgText } from "@/lib/haccp/cooling-text";

const t0 = new Date("2026-12-11T11:00:00Z"); // 12:00 à Paris
const at = (min: number) => new Date(t0.getTime() + min * 60_000);
const pt = (min: number, temp: string, kind: CurvePoint["kind"] = "point", note?: string): CurvePoint => ({
  at: at(min),
  temp,
  kind,
  note,
});

describe("refroidissement rapide : courbe mesurée", () => {
  it("sortie de zone de danger = première MESURE sous la cible, jamais interpolée", () => {
    const curve = [pt(0, "75.0", "debut"), pt(30, "45.0"), pt(70, "12.0"), pt(95, "8.0", "fin")];
    const a = analyseCooling(curve, { finished: true });
    expect(a.dangerMinutes).toBe(95);
    expect(a.dangerExitAt).toEqual(at(95));
    expect(a.conform).toBe(true);
  });
  it("un point intermédiaire sous 10 °C compte, même si la fin est prise plus tard", () => {
    const a = analyseCooling([pt(0, "70.0", "debut"), pt(80, "9.5"), pt(150, "4.0", "fin")], { finished: true });
    expect(a.dangerMinutes).toBe(80);
    expect(a.conform).toBe(true);
  });
  it("hors délai ou jamais sous la cible : non conforme, motif en clair", () => {
    const late = analyseCooling([pt(0, "70.0", "debut"), pt(60, "30.0"), pt(135, "9.0", "fin")], { finished: true });
    expect(late.conform).toBe(false);
    expect(late.problems.join()).toMatch(/2 h 15.*plus de 2 h/);
    const never = analyseCooling([pt(0, "70.0", "debut"), pt(100, "12.0", "fin")], { finished: true });
    expect(never.problems).toEqual(["pas descendu sous 10 °C", "jamais mesuré sous 10 °C"]);
  });
  it("seuils plus stricts de la méthode (cellule : 3 °C en 90 min)", () => {
    const a = analyseCooling([pt(0, "80.0", "debut"), pt(60, "8.0"), pt(85, "2.5", "fin")], {
      targetTemp: "3",
      maxMinutes: 90,
      finished: true,
    });
    expect(a.dangerMinutes).toBe(85);
    expect(a.conform).toBe(true);
    expect(
      analyseCooling([pt(0, "80.0", "debut"), pt(100, "2.0", "fin")], {
        targetTemp: "3",
        maxMinutes: 90,
        finished: true,
      }).conform,
    ).toBe(false);
  });
  it("en cours : délai dépassé signalé, départ sous 63 °C et mesures espacées en remarque", () => {
    const run = analyseCooling([pt(0, "55.0", "debut"), pt(70, "20.0")], {
      finished: false,
      now: at(125),
      checkEveryMinutes: 30,
    });
    expect(run.conform).toBe(false);
    expect(run.problems[0]).toMatch(/délai de 2 h dépassé/);
    expect(run.remarks.join()).toMatch(/sous 63 °C/);
    expect(run.remarks.join()).toMatch(/1 h 10 entre deux mesures/);
    expect(analyseCooling([pt(0, "70.0", "debut"), pt(40, "30.0")], { finished: false, now: at(50) }).conform).toBe(
      true,
    );
  });
  it("rappel de la prochaine mesure, arrêté une fois sous la cible", () => {
    expect(nextCheckAt([pt(0, "70.0", "debut"), pt(30, "40.0")], 30)).toEqual(at(60));
    expect(nextCheckAt([pt(0, "70.0", "debut"), pt(30, "9.0")], 30)).toBeNull();
    expect(nextCheckAt([pt(0, "70.0", "debut")], null)).toBeNull();
  });
  it("réglages bornés par la règle : jamais moins strict", () => {
    expect(validateCoolingSettings("10.0", 120, 30)).toBeNull();
    expect(validateCoolingSettings("12.0", 120, null)).toMatch(/10 °C/);
    expect(validateCoolingSettings("3.0", 150, null)).toMatch(/120/);
    expect(validateCoolingSettings("3.0", 90, 2)).toMatch(/rappel/i);
  });
  it("textes du registre : durée, courbe, quantités", () => {
    expect(formatMinutes(45)).toBe("45 min");
    expect(formatMinutes(120)).toBe("2 h");
    expect(formatMinutes(95)).toBe("1 h 35");
    expect(kgText("6.00")).toBe("6");
    expect(kgText("4.50")).toBe("4,5");
    expect(kgText("10")).toBe("10");
    const row = {
      coolingMethod: "cellule",
      coolingMethodName: "Cellule cuisine",
      quantityKg: "6.00",
      container: null,
      targetTemp: "10.0",
      maxMinutes: 120,
      dangerMinutes: 95,
      dangerExitAt: at(95),
      status: "termine",
      endAt: at(95),
    };
    expect(dangerExitText(row)).toBe("sous 10 °C en 1 h 35 (à 13:35)");
    expect(
      coolingCurveText(
        [pt(0, "75.0", "debut"), pt(30, "40.0", "point", "passage en cellule"), pt(95, "8.0", "fin")],
        row,
      ),
    ).toBe("12:00 75,0 °C → 12:30 40,0 °C (passage en cellule) → 13:35 8,0 °C · sous 10 °C en 1 h 35 (à 13:35)");
    expect(dangerExitText({ ...row, dangerMinutes: null, dangerExitAt: null })).toBe("jamais mesuré sous 10 °C");
    // Refroidissement noté en deux mesures (températures produit) : la fin sous 10 °C n'est plus dite « jamais mesurée ».
    expect(dangerExitText({ ...row, dangerMinutes: null, dangerExitAt: null, endTemp: "8.0" })).toBe(
      "sous 10 °C à la dernière mesure (13:35)",
    );
    // C01-302 : annulé avant la fin, il restait « en cours » pour toujours au registre, à l'export et au dossier.
    const ouvert = { ...row, dangerMinutes: null, dangerExitAt: null, status: "en_cours", endAt: null };
    expect(dangerExitText(ouvert)).toBe("en cours");
    expect(dangerExitText({ ...ouvert, cancelledAt: at(20) })).toBe("annulé avant la mesure de fin");
  });
});

describe("HACCP-14 : délai jugé à la seconde", () => {
  it("2 h 00 min 29 s n'est plus arrondi à 2 h (non conforme), 2 h pile reste conforme", () => {
    const sec = (s: number) => new Date(t0.getTime() + s * 1000);
    const curve = (exitSec: number): CurvePoint[] => [
      { at: t0, temp: "70", kind: "debut" },
      { at: sec(exitSec), temp: "8", kind: "fin" },
    ];
    expect(analyseCooling(curve(7229), { finished: true }).conform).toBe(false);
    expect(analyseCooling(curve(7200), { finished: true }).conform).toBe(true);
    // C01-206 : le motif ne se contredit pas (« en 2 h (plus de 2 h) »).
    expect(analyseCooling(curve(7229), { finished: true }).problems).toEqual([
      "zone de danger quittée après plus de 2 h",
    ]);
    expect(
      analyseCooling([{ at: t0, temp: "70", kind: "debut" }], { finished: false, now: sec(7229) }).problems,
    ).toHaveLength(1);
  });
});
