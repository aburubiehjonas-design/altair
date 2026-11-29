import { describe, expect, it } from "vitest";
import { inRunWindow, isTrigger, matches, situationKey } from "@/lib/automations/rules";

describe("automatisations : règles", () => {
  it("gravité : « urgentes seulement » ignore ce qui est à surveiller", () => {
    const s = { kind: "stock", severity: "warning" as const, title: "Beurre : sous le minimum", detail: "", href: "/stocks/produits/1" };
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
