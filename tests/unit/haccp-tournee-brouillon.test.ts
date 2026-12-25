import { describe, expect, it } from "vitest";
import { ROUND_DRAFT_MAX_AGE_MS, readRoundDraft, roundDraftFromForm, roundDraftKey } from "@/lib/haccp/round-draft";
import { heureParis } from "@/lib/format/heure-paris";

/** Appli HACCP, tour 6 : une tournée interrompue garde les températures déjà tapées, sans jamais mal les dater. */
const T0 = Date.UTC(2026, 11, 23, 18, 5);
const form = (o: Record<string, [string, string?, string?]>) => {
  const f = new FormData();
  for (const [id, [t, a, c]] of Object.entries(o)) {
    f.append("equipmentId", id);
    f.set(`t:${id}`, t);
    if (a !== undefined) f.set(`a:${id}`, a);
    if (c !== undefined) f.set(`c:${id}`, c);
  }
  return f;
};

describe("Brouillon de tournée", () => {
  it("garde les seules températures tapées, avec action et commentaire", () => {
    const raw = roundDraftFromForm(
      form({ f1: ["12", "Porte refermée", "joint"], f2: ["-19,5"], f3: [""], f4: ["-"] }),
      T0,
    );
    expect(readRoundDraft(raw, T0 + 60_000, ["f1", "f2", "f3", "f4"])).toEqual({
      at: T0,
      draft: { f1: { t: "12", a: "Porte refermée", c: "joint" }, f2: { t: "-19,5", a: "", c: "" } },
    });
  });

  it("rien de tapé : aucun brouillon", () => {
    expect(roundDraftFromForm(form({ f1: [""], f2: ["-"] }), T0)).toBeNull();
  });

  it("30 minutes au plus : au-delà, l'heure du relevé serait fausse", () => {
    const raw = roundDraftFromForm(form({ f1: ["3"] }), T0);
    expect(readRoundDraft(raw, T0 + ROUND_DRAFT_MAX_AGE_MS, ["f1"])).not.toBeNull();
    expect(readRoundDraft(raw, T0 + ROUND_DRAFT_MAX_AGE_MS + 1, ["f1"])).toBeNull();
    expect(readRoundDraft(raw, T0 - 3_600_000, ["f1"])).toBeNull();
  });

  it("équipement retiré entre-temps ou contenu abîmé : ignoré", () => {
    const raw = roundDraftFromForm(form({ f1: ["3"] }), T0)!;
    expect(readRoundDraft(raw, T0, ["autre"])).toBeNull();
    expect(readRoundDraft(raw.slice(0, 20), T0, ["f1"])).toBeNull();
    expect(readRoundDraft(raw.replace('"t":"3"', '"t":3'), T0, ["f1"])).toBeNull();
    expect(roundDraftKey("a")).not.toBe(roundDraftKey("b"));
  });

  it("l'heure affichée est celle de Paris", () => {
    expect(heureParis(T0)).toBe("19 h 05");
  });
});
