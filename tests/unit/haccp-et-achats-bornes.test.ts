import { describe, expect, it } from "vitest";
import { splitSteps } from "@/lib/haccp/corrective-text";
import { lireEcart } from "@/lib/haccp/heure-serveur";
import { normalizeTimes } from "@/lib/haccp/now";
import { RENEWAL_CHOICES, renewalDate } from "@/lib/haccp/personnel";
import {
  DRAFT_MAX_AGE_MS,
  readReceptionDraft,
  writeReceptionDraft,
  type ReceptionDraft,
} from "@/lib/haccp/reception-draft";
import { readRoundDraft } from "@/lib/haccp/round-draft";
import { periodCovered } from "@/lib/purchasing/dashboard";
import { lossUnits } from "@/lib/purchasing/loss-units";
import { filterProducts } from "@/lib/purchasing/product-filter";
import { compareZones } from "@/lib/stock/storage-zones";

/** Bornes de l'HACCP et des achats : attendus calculés à la main (chantier 12, tour 162). */
describe("HACCP", () => {
  it("consignes : deux étapes numérotées suffisent, une seule ne coupe rien", () => {
    expect(splitSteps("Frigo chaud. 1. Fermer la porte. 2. Reprendre la mesure.")).toEqual({
      intro: "Frigo chaud.",
      steps: ["Fermer la porte.", "Reprendre la mesure."],
    });
    const one = "Frigo chaud. 1. Fermer la porte.";
    expect(splitSteps(one)).toEqual({ intro: one, steps: [] });
  });

  it("heures de relevé : quatre au plus, dans l'ordre de la journée de service", () => {
    expect(normalizeTimes(["01:00", "20:00", "9:00", "09:00", "16:00", " 12:00 ", "12:00"])).toEqual([
      "09:00",
      "12:00",
      "16:00",
      "20:00",
    ]);
  });

  it("écart d'horloge gardé 12 heures, pas une milliseconde de plus", () => {
    const at = 1_000_000_000;
    expect(lireEcart(`5000|${at}`, at + 12 * 3_600_000)).toBe(5000);
    expect(lireEcart(`5000|${at}`, at + 12 * 3_600_000 + 1)).toBe(0);
    expect(lireEcart(null, at)).toBe(0);
  });

  it("brouillon de tournée gardé 30 minutes", () => {
    const at = 1_000_000_000;
    const raw = JSON.stringify({ v: 1, at, d: { f1: { t: "3,5", a: "", c: "" } } });
    expect(readRoundDraft(raw, at + 30 * 60_000, ["f1"])?.at).toBe(at);
    expect(readRoundDraft(raw, at + 30 * 60_000 + 1, ["f1"])).toBeNull();
  });

  it("brouillon de réception gardé 3 heures", () => {
    const t = { neg: false, digits: "" };
    const d: ReceptionDraft = {
      supplier: "Fournisseur fictif",
      newSupplier: "",
      deliveryNote: "",
      goods: [],
      declared: null,
      problem: "",
      correctiveAction: "",
      decision: "",
      comment: "",
      temps: { frais: t, surgele: t, autres: t },
      extras: [],
      photo: false,
    };
    const at = 1_000_000_000;
    expect(DRAFT_MAX_AGE_MS).toBe(10_800_000);
    expect(readReceptionDraft(writeReceptionDraft(d, at), at + 10_800_000)).toEqual({ at, draft: d });
    expect(readReceptionDraft(writeReceptionDraft(d, at), at + 10_800_001)).toBeNull();
  });

  it("rappel de formation : le premier choix n'en pose aucun", () => {
    expect(RENEWAL_CHOICES.map((c) => renewalDate("2026-02-10", c.years))).toEqual([null, "2029-02-10", "2031-02-10"]);
  });
});

describe("achats et stock", () => {
  it("unités d'une perte : jamais deux fois la même", () => {
    const units = (o: object) => lossUnits({ name: "Produit", unit: "piece", ...o }).map((u) => u.value);
    expect(units({ unit: "L", netQuantity: "5", netUnit: "L" }).sort()).toEqual(["L", "cl", "ml"]);
    expect(units({ netQuantity: "75", netUnit: "cl" })).toEqual(expect.arrayContaining(["L", "cl", "ml"]));
    expect(units({ netQuantity: "2.5", netUnit: "kg" })).toEqual(expect.arrayContaining(["kg", "g"]));
  });

  it("zones : celles d'ALTAIR d'abord, puis les autres par ordre alphabétique, « Sans zone » à la fin", () => {
    const zones = ["Annexe", "Sans zone", "Cave", "Bar", "Zinc", "Chambre froide"];
    expect([...zones].sort(compareZones)).toEqual(["Chambre froide", "Bar", "Cave", "Annexe", "Zinc", "Sans zone"]);
    expect([compareZones("Annexe", "Cave"), compareZones("Cave", "Annexe")]).toEqual([1, -1]);
  });

  it("période comparable dès que la première réception tombe son premier jour", () => {
    const p = { from: "2026-11-01", to: "2026-11-30" } as Parameters<typeof periodCovered>[0];
    expect(["2026-11-01", "2026-11-02", null].map((d) => periodCovered(p, d))).toEqual([true, false, false]);
  });

  it("recherche : le mot cherché plus loin dans le nom passe avant un mot qui le contient", () => {
    const names = (q: string, ...l: string[]) =>
      filterProducts(
        l.map((name) => ({ name })),
        q,
      ).map((x) => x.name);
    expect(names("lait", "Cailait", "Cailait au lait", "Lait entier")).toEqual([
      "Lait entier",
      "Cailait au lait",
      "Cailait",
    ]);
  });
});
