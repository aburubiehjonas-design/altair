import { describe, expect, it } from "vitest";
import { slowness, type ClientMeasureRow } from "@/lib/services/platform/client-measures";

const m = (metric: ClientMeasureRow["metric"], p75: number, n = 50): ClientMeasureRow => ({
  route: "/x",
  platform: "web",
  metric,
  p75,
  n,
});

/** Tri « les plus lents d'abord » de Vitesse réelle (C14-191). */
describe("Lenteur d'un écran", () => {
  it("retient la pire mesure rapportée à son seuil", () => {
    expect(slowness({ LCP: m("LCP", 1250), INP: m("INP", 600), CLS: m("CLS", 0.05) })).toBe(3);
    expect(slowness({ LCP: m("LCP", 2500) })).toBe(1);
  });
  it("ne conclut rien sur trop peu de visites", () => {
    expect(slowness({ LCP: m("LCP", 90_000, 3) })).toBe(0);
    expect(slowness({})).toBe(0);
  });
});
