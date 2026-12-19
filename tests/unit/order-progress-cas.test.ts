import { describe, expect, it } from "vitest";
import { cutoffLabel, minimumProgress, minutesBeforeCutoff } from "@/lib/purchasing/order-progress";

/** Achats : barre du minimum de commande et heure limite, cas limites (audit d'architecture ARC-24, v0.622). */
describe("minimum de commande", () => {
  it("pas de minimum, minimum nul ou négatif : pas de barre", () => {
    expect(minimumProgress("10", null)).toBeNull();
    expect(minimumProgress("10", "0")).toBeNull();
    expect(minimumProgress("10", "-5")).toBeNull();
  });

  it("rouge sous 50 %, orange à partir de 50 %, vert une fois atteint, jamais 100 % trop tôt", () => {
    expect(minimumProgress("0", "200")).toEqual({ pct: 0, missing: "200", tone: "danger" });
    expect(minimumProgress("99.99", "200")).toEqual({ pct: 49, missing: "100.01", tone: "danger" });
    expect(minimumProgress("100", "200")).toEqual({ pct: 50, missing: "100", tone: "warning" });
    expect(minimumProgress("199.99", "200")).toEqual({ pct: 99, missing: "0.01", tone: "warning" });
    expect(minimumProgress("200", "200")).toEqual({ pct: 100, missing: "0", tone: "success" });
    expect(minimumProgress("350", "200")).toEqual({ pct: 100, missing: "0", tone: "success" });
  });
});

describe("heure limite", () => {
  it("minutes restantes, passée, absente", () => {
    expect(minutesBeforeCutoff("09:30", "11:45")).toBe(135);
    expect(minutesBeforeCutoff("12:00", "11:00")).toBe(-60);
    expect(minutesBeforeCutoff("12:00", null)).toBeNull();
  });

  it("libellés : heures et minutes, heures pile, minutes seules, passée", () => {
    expect(cutoffLabel(null)).toBeNull();
    expect(cutoffLabel(0)).toBe("heure limite passée");
    expect(cutoffLabel(-5)).toBe("heure limite passée");
    expect(cutoffLabel(135)).toBe("encore 2 h 15");
    expect(cutoffLabel(125)).toBe("encore 2 h 05");
    expect(cutoffLabel(120)).toBe("encore 2 h");
    expect(cutoffLabel(40)).toBe("encore 40 min");
  });
});
