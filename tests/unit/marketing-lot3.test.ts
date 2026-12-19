/** Audit Marketing lot 3 (v0.636) : liens suivis, UTM, réservations par origine affichées comme estimation. */
import { describe, expect, it } from "vitest";
import { attributionLines } from "@/lib/marketing/monthly-report";
import { configPlacementOf, isLinkPlacement, linkPlacementSource, withUtm } from "@/lib/reservations/channels";

describe("liens « Réserver » suivis", () => {
  it("liens en plus : suivent un emplacement réglable, origine propre", () => {
    expect(configPlacementOf("facebook")).toBe("instagram");
    expect(configPlacementOf("actualites")).toBe("google");
    expect(configPlacementOf("newsletter")).toBe("site");
    expect(configPlacementOf("google")).toBe("google");
    expect(linkPlacementSource("newsletter")).toBe("email");
    expect(isLinkPlacement("tiktok")).toBe(false);
  });
  it("UTM selon l'emplacement", () => {
    const u = new URL(withUtm("https://www.opentable.fr/r/le-jour", "actualites"));
    expect(Object.fromEntries(u.searchParams)).toEqual({
      utm_source: "google",
      utm_medium: "organic",
      utm_campaign: "actualites",
    });
  });
  it("réservations par origine : la plus fréquente d'abord, écrite comme estimation", () => {
    const l = attributionLines({ bySource: { telephone: 3, google: 5, site: 0 }, total: 8, clicks: { facebook: 2 } });
    expect(l[0]).toBe("8 réservations : Google 5 · Téléphone 3");
    expect(l[1]).toBe("Clics sur les liens « Réserver » : Facebook 2");
    expect(l[2]).toMatch(/^Estimation/);
  });
});
