import { describe, expect, it } from "vitest";
import { inRunWindow, isTrigger, matches, situationKey } from "@/lib/automations/rules";

describe("automatisations : règles", () => {
  it("gravité : « urgentes seulement » ignore ce qui est à surveiller", () => {
    const s = {
      kind: "stock",
      severity: "warning" as const,
      title: "Beurre : sous le minimum",
      detail: "",
      href: "/stocks/produits/1",
    };
    expect(matches({ trigger: "stock", minSeverity: "warning" }, s)).toBe(true);
    expect(matches({ trigger: "stock", minSeverity: "danger" }, s)).toBe(false);
    expect(matches({ trigger: "stock", minSeverity: "danger" }, { ...s, severity: "danger" })).toBe(true);
    expect(matches({ trigger: "haccp", minSeverity: "warning" }, s)).toBe(false);
  });

  it("clé stable quand le titre change (compteurs), heures de passage", () => {
    expect(situationKey({ kind: "haccp", href: "/haccp/releves?e=1" })).toBe("haccp|/haccp/releves?e=1");
    expect(inRunWindow(6)).toBe(false);
    expect(inRunWindow(7)).toBe(true);
    expect(inRunWindow(21)).toBe(true);
    expect(inRunWindow(22)).toBe(false);
    expect(isTrigger("relance")).toBe(true);
    expect(isTrigger("meteo")).toBe(false);
  });
});

import { D } from "@/lib/finance";
import {
  ACTION_PERMISSION,
  TRIGGERS,
  TRIGGER_GROUPS,
  creditOccurrenceKey,
  isActionAllowed,
  isOnceTrigger,
  maintenanceOccurrenceKey,
  parseRuleParams,
  reorderAmount,
  stockOccurrenceKey,
} from "@/lib/automations/rules";

describe("automatisations qui préparent (v0.88)", () => {
  it("actions permises selon la situation ; droits requis", () => {
    expect(isActionAllowed("notify", "haccp")).toBe(true);
    expect(isActionAllowed("notify", "retard")).toBe(true);
    expect(isActionAllowed("draft_purchase_order", "stock")).toBe(true);
    expect(isActionAllowed("draft_purchase_order", "reception")).toBe(false);
    expect(isActionAllowed("draft_credit_request", "reception")).toBe(true);
    expect(isActionAllowed("draft_maintenance_request", "maintenance")).toBe(true);
    expect(isActionAllowed("draft_maintenance_request", "stock")).toBe(false);
    expect(isActionAllowed("commander", "stock")).toBe(false);
    expect(isActionAllowed("notify", "meteo")).toBe(false);
    expect(ACTION_PERMISSION).toEqual({
      draft_purchase_order: "purchases.manage",
      draft_credit_request: "purchases.manage",
      draft_maintenance_request: "maintenance.manage",
    });
  });

  it("codes uniques, groupes connus ; « Événements » garde devis_accepte ; « prix » garde son code", () => {
    const codes = TRIGGERS.map((t) => t.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const t of TRIGGERS) expect(TRIGGER_GROUPS.some((g) => g.code === t.group)).toBe(true);
    expect(TRIGGERS.filter((t) => t.group === "evenement").map((t) => t.code)).toContain("devis_accepte");
    expect(TRIGGER_GROUPS.find((g) => g.code === "evenement")!.label).toMatch(/^Événements/);
    expect(TRIGGERS.find((t) => t.code === "prix")!.group).toBe("finance");
    expect(isOnceTrigger("retard")).toBe(true);
    expect(isOnceTrigger("ecart_stock")).toBe(true);
    expect(isOnceTrigger("devis_accepte")).toBe(true);
    expect(isOnceTrigger("stock")).toBe(false);
  });

  it("seuils : décimales en chaîne, flottant refusé, montant obligatoire pour l'écart de stock, minutes entières", () => {
    expect(parseRuleParams("masse_salariale", { thresholdPct: "32,5" })).toEqual({ thresholdPct: "32.5" });
    expect(parseRuleParams("masse_salariale", { thresholdPct: "" })).toEqual({});
    expect(() => parseRuleParams("food_cost", { thresholdPct: 0.1 })).toThrow(/invalide/);
    expect(parseRuleParams("food_cost", { thresholdPct: 30 })).toEqual({ thresholdPct: "30" });
    expect(() => parseRuleParams("food_cost", { thresholdPct: "120" })).toThrow(/entre 0 et 100/);
    expect(() => parseRuleParams("ecart_stock", {})).toThrow(/montant/);
    expect(parseRuleParams("ecart_stock", { minAmountEur: "150,5" })).toEqual({ minAmountEur: "150.50" });
    expect(parseRuleParams("retard", {})).toEqual({ minutes: 15 });
    expect(parseRuleParams("retard", { minutes: "20" })).toEqual({ minutes: 20 });
    expect(() => parseRuleParams("retard", { minutes: "2" })).toThrow(/Minutes/); // sous la tolérance de la pointeuse
    expect(() => parseRuleParams("heures_sup", { minutes: "12.5" })).toThrow(/entier/);
    expect(parseRuleParams("stock", { thresholdPct: "10", minutes: "4" })).toEqual({}); // sans objet : ignorés
  });

  it("clés d'occurrence stables, factures triées, 300 caractères au plus", () => {
    expect(stockOccurrenceKey("e1", "i1", "2026-11-20")).toBe("po|e1|i1|2026-11-20");
    expect(stockOccurrenceKey("e1", "i1", null)).toBe("po|e1|i1|initial");
    expect(creditOccurrenceKey("o1", ["b", "a"])).toBe(creditOccurrenceKey("o1", ["a", "b"]));
    expect(creditOccurrenceKey("o1", [])).toBe("da|o1|");
    expect(creditOccurrenceKey("o1", ["a"])).not.toBe(creditOccurrenceKey("o1", ["a", "b"]));
    expect(maintenanceOccurrenceKey({ issueId: "p1" })).toBe("mi|issue:p1");
    expect(maintenanceOccurrenceKey({ equipmentId: "e1", nextDue: "2026-10-01" })).toBe("mi|service:e1|2026-10-01");
    expect(
      creditOccurrenceKey(
        "o1",
        Array.from({ length: 30 }, (_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, "0")}`),
      ).length,
    ).toBeLessThanOrEqual(300);
  });

  it("quantité proposée : cible, minimum seul, aucune (Donnée manquante), colis arrondis au supérieur", () => {
    const q = (quantity: string | null, min: string | null, target: string | null, pack: string | null = null) =>
      reorderAmount({
        quantity: quantity === null ? null : new D(quantity),
        minStock: min ? new D(min) : null,
        targetStock: target ? new D(target) : null,
        packSize: pack,
      });
    expect(q("2", "5", "12").amount!.toString()).toBe("10");
    expect(q("2", "5", null).amount!.toString()).toBe("3");
    expect(q("2", null, null).amount).toBeNull();
    expect(q(null, "5", "12").amount).toBeNull();
    const packs = q("2", "5", "12", "6");
    expect(packs.inPacks).toBe(true);
    expect(packs.amount!.toString()).toBe("2"); // 10 unités → 2 colis de 6
    expect(packs.units!.toString()).toBe("12");
    expect(q("-3", "5", null).amount!.toString()).toBe("8"); // rupture négative
  });
});

describe("réputation (v0.90) : déclencheur « avis_negatif »", () => {
  it("événement signalé une seule fois, dans le groupe « evenement » ; danger = alerte immédiate seulement", () => {
    const t = TRIGGERS.find((x) => x.code === "avis_negatif");
    expect(t).toMatchObject({ group: "evenement", source: "evenement", once: true });
    expect(isOnceTrigger("avis_negatif")).toBe(true);
    expect(isTrigger("avis_negatif")).toBe(true);
    const s = {
      kind: "avis_negatif",
      severity: "warning" as const,
      title: "t",
      detail: "d",
      href: "/reputation/x",
      occurrenceKey: "avis_negatif|x",
    };
    expect(matches({ trigger: "avis_negatif", minSeverity: "danger" }, s)).toBe(false);
    expect(matches({ trigger: "avis_negatif", minSeverity: "warning" }, s)).toBe(true);
    expect(situationKey(s)).toBe("avis_negatif|x");
  });
});
