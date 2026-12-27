import { describe, expect, it } from "vitest";
import {
  expressGapTotal,
  expressLine,
  expressUnvalued,
  expressWeight,
  pickExpressItems,
  weekStart,
  type ExpressCandidate,
} from "@/lib/purchasing/express-count";
import { categoryOf, resolveEnabled } from "@/lib/notify/catalog";
import { deliveryMessage } from "@/lib/services/purchasing/delivery-alerts";

const c = (name: string, expected: string | null, unitCost: string | null, purchased = "0"): ExpressCandidate => ({
  itemId: name,
  name,
  unit: "kg",
  expected,
  unitCost,
  purchased,
});

describe("Inventaire express : choix des 20 produits", () => {
  it("poids = valeur du stock attendu, sinon valeur achetée ; sans prix, impossible à classer", () => {
    expect(expressWeight(c("a", "3", "10"))!.toFixed()).toBe("30");
    expect(expressWeight(c("b", null, "4", "5"))!.toFixed()).toBe("20");
    expect(expressWeight(c("c", "-2", "4", "1"))!.toFixed()).toBe("4");
    expect(expressWeight(c("d", "3", null, "9"))).toBeNull();
    expect(expressWeight(c("e", "0", "5", "0"))).toBeNull();
  });

  it("les plus lourds d'abord, ordre stable par nom, limité", () => {
    const list = [c("Sel", "1", "1"), c("Bœuf", "10", "20"), c("Agneau", "10", "20"), c("Vide", null, null)];
    expect(pickExpressItems(list).map((x) => x.name)).toEqual(["Agneau", "Bœuf", "Sel"]);
    expect(pickExpressItems(list, 1).map((x) => x.name)).toEqual(["Agneau"]);
  });

  it("écart = compté − attendu, chiffré au centime ; attendu inconnu = Donnée manquante (null)", () => {
    expect(expressLine(c("Bœuf", "10", "20.555"), "8.5")).toMatchObject({ gap: "-1.5", gapValue: "-30.83" });
    expect(expressLine(c("Sel", null, "1"), "2")).toMatchObject({ gap: null, gapValue: null });
    const lines = [expressLine(c("Bœuf", "10", "20"), "9"), expressLine(c("Riz", "2", "3"), "3")];
    expect(expressGapTotal(lines)).toBe("-17.00");
    expect(expressGapTotal([expressLine(c("Sel", null, "1"), "2")])).toBeNull();
    // Le total ne compte pas les lignes sans attendu ou sans coût : la page dit combien (C03-319).
    expect(expressUnvalued(lines)).toBe(0);
    expect(expressUnvalued([...lines, expressLine(c("Sel", null, "1"), "2")])).toBe(1);
  });

  it("semaine du lundi", () => {
    expect(weekStart("2026-12-23")).toBe("2026-12-21");
    expect(weekStart("2026-12-21")).toBe("2026-12-21");
    expect(weekStart("2026-12-27")).toBe("2026-12-21");
  });
});

describe("Notifications Achats", () => {
  it("écart au bon, livraisons et validations rangés dans « Achats », téléphone activé d'office", () => {
    for (const k of [
      "ecart_fournisseur",
      "livraison_du_jour",
      "livraison_en_retard",
      "commande_a_valider",
      "commande_validee",
      "commande_refusee",
      "commande_annulee",
    ])
      expect(categoryOf(k).code).toBe("achats");
    expect(resolveEnabled("achats", "push", undefined)).toBe(true);
    expect(resolveEnabled("achats", "email", undefined)).toBe(false);
  });

  it("textes groupés par établissement", () => {
    expect(deliveryMessage("du_jour", "Bistrot", [{ supplier: "Metro", expectedDate: "2026-12-21" }]).title).toBe(
      "Livraison attendue aujourd'hui à Bistrot : Metro",
    );
    expect(deliveryMessage("en_retard", "Le Port", [{ supplier: "Metro", expectedDate: "2026-12-21" }]).title).toBe(
      "Livraison en retard au Port : Metro",
    );
    const late = deliveryMessage("en_retard", "Bistrot", [
      { supplier: "Metro", expectedDate: "2026-12-20" },
      { supplier: "Primeur", expectedDate: "2026-12-19" },
    ]);
    expect(late.title).toBe("2 livraisons en retard à Bistrot");
    expect(late.body).toBe("Metro (prévue le 20/12) · Primeur (prévue le 19/12)");
    const six = ["A", "B", "C", "D", "E", "F"].map((supplier) => ({ supplier, expectedDate: "2026-12-20" }));
    expect(deliveryMessage("en_retard", "Bistrot", six).body).toMatch(/D \(prévue le 20\/12\) et 2 autres$/);
  });
});
