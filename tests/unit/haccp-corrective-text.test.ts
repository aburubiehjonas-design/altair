import { describe, expect, it } from "vitest";
import {
  CORRECTIVE_ACTIONS,
  correctiveTextProblem,
  IMMEDIATE_ACTIONS,
  isImmediateAction,
  proposalValidated,
  splitSteps,
} from "@/lib/haccp/corrective-text";
import { reminderStep } from "@/lib/services/haccp/haccp-corrective-rappels";

describe("texte d'action corrective (HX-01)", () => {
  it.each(["ok", "OK.", "vu.", "Vu", "rien", "fait", "RAS", "R.A.S", "  ", "", "ok fait", "c'est fait", "test"])(
    "refuse « %s »",
    (t) => expect(correctiveTextProblem(t)).not.toBeNull(),
  );
  it.each([...CORRECTIVE_ACTIONS, "Technicien appelé", "Produits jetés, frigo réglé à 2 °C"])("accepte « %s »", (t) =>
    expect(correctiveTextProblem(t)).toBeNull(),
  );
  it("mesures immédiates connues seulement", () => {
    expect(IMMEDIATE_ACTIONS.every((a) => isImmediateAction(a.code))).toBe(true);
    expect(isImmediateAction("nimporte")).toBe(false);
  });
});

describe("paliers de relance (HX-11)", () => {
  const t0 = new Date("2026-12-19T08:00:00Z");
  const at = (h: number) => new Date(t0.getTime() + h * 3_600_000);
  it("rien avant 2 h, puis 2 h, 24 h, 72 h", () => {
    expect(reminderStep(t0, at(1.9))).toBeNull();
    expect(reminderStep(t0, at(2))?.key).toBe("2h");
    expect(reminderStep(t0, at(23))?.key).toBe("2h");
    expect(reminderStep(t0, at(25))?.key).toBe("24h");
    expect(reminderStep(t0, at(80))?.key).toBe("72h");
  });
});

describe("consignes numérotées lisibles (C01-037)", () => {
  it("sépare le constat et les étapes", () => {
    expect(
      splitSteps("3 malades signalés. 1. Ne rien jeter : garder à 3 °C. 2. Prévenir l'ARS. 3. Préparer l'enquête."),
    ).toEqual({
      intro: "3 malades signalés.",
      steps: ["Ne rien jeter : garder à 3 °C.", "Prévenir l'ARS.", "Préparer l'enquête."],
    });
  });
  it.each(["Mesure de 9 °C. 2 produits jetés.", "Lot 1. Frigo du bas", "Livraison du 3. Colis ouvert", ""])(
    "ne coupe jamais un texte ordinaire : « %s »",
    (t) => expect(splitSteps(t)).toEqual({ intro: t, steps: [] }),
  );
});

describe("action proposée et validée (C01-324)", () => {
  const gap = { immediateAction: "jetes", proposedAction: "4 barquettes au bac", actionTaken: null };
  it("seule la clôture avec les mots du salarié lui est attribuée", () => {
    expect(proposalValidated({ ...gap, actionTaken: "Produits jetés : 4 barquettes au bac" })).toBe(true);
    expect(proposalValidated({ ...gap, immediateAction: null, actionTaken: "4 barquettes au bac" })).toBe(true);
    expect(proposalValidated({ ...gap, actionTaken: "Enregistrement annulé : mauvais frigo" })).toBe(false);
    expect(proposalValidated({ ...gap, proposedAction: null, actionTaken: "Porte refermée" })).toBe(false);
    expect(proposalValidated(gap)).toBe(false);
  });
});
