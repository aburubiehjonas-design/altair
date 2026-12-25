import { describe, expect, it } from "vitest";
import {
  DRAFT_MAX_AGE_MS,
  readReceptionDraft,
  receptionDraftKey,
  writeReceptionDraft,
  type ReceptionDraft,
} from "@/lib/haccp/reception-draft";
import { impossibleTemperature } from "@/lib/haccp/offline-queue";
import { parseTemperature } from "@/lib/haccp/rules";

/** Appli HACCP, tour 4 : une réception interrompue est reprise, et une température impossible est refusée sur l'appareil. */
const T0 = Date.UTC(2026, 11, 23, 9, 0);
const empty: ReceptionDraft = {
  supplier: "",
  newSupplier: "",
  deliveryNote: "",
  goods: [],
  declared: null,
  problem: "",
  correctiveAction: "",
  decision: "",
  comment: "",
  temps: { frais: { neg: false, digits: "" }, surgele: { neg: true, digits: "" }, autres: { neg: false, digits: "" } },
  extras: [],
  photo: false,
};
const filled: ReceptionDraft = {
  ...empty,
  supplier: "nom:Boucherie fictive",
  goods: ["frais", "surgele"],
  declared: false,
  problem: "Carton écrasé",
  temps: { ...empty.temps, frais: { neg: false, digits: "3,5" } },
};

describe("Brouillon de réception", () => {
  it("rend la saisie telle quelle, avec son heure", () => {
    expect(readReceptionDraft(writeReceptionDraft(filled, T0), T0 + 60_000)).toEqual({ at: T0, draft: filled });
  });

  it("formulaire vide : rien n'est gardé ; une photo seule compte comme une saisie", () => {
    expect(writeReceptionDraft(empty, T0)).toBeNull();
    expect(writeReceptionDraft({ ...empty, photo: true }, T0)).not.toBeNull();
  });

  it("trop vieux, daté du futur, abîmé ou d'une autre version : ignoré", () => {
    const raw = writeReceptionDraft(filled, T0)!;
    expect(readReceptionDraft(raw, T0 + DRAFT_MAX_AGE_MS + 1)).toBeNull();
    expect(readReceptionDraft(raw, T0 - 3_600_000)).toBeNull();
    expect(readReceptionDraft(raw.replace('"v":1', '"v":0'), T0)).toBeNull();
    expect(readReceptionDraft(raw.slice(0, 40), T0)).toBeNull();
    expect(readReceptionDraft(raw.replace('"frais","surgele"', '"frais","script"'), T0)).toBeNull();
    expect(readReceptionDraft(null, T0)).toBeNull();
  });

  it("un brouillon par établissement", () => {
    expect(receptionDraftKey("a")).not.toBe(receptionDraftKey("b"));
  });
});

describe("Température impossible", () => {
  it("même limite que le serveur", () => {
    for (const v of ["999", "-61", "300,1", "abc", "3,5,2", "-60", "300", "3,5", "−18", "0"]) {
      let refused = false;
      try {
        parseTemperature(v);
      } catch {
        refused = true;
      }
      expect(impossibleTemperature(v), v).toBe(refused);
    }
  });
});
