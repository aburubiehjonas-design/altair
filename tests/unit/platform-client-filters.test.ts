/** Refonte de l'administration ALTAIR (v0.660) : filtres de la liste des clients. */
import { describe, expect, it } from "vitest";
import { countClientFilters, matchesClientFilter, parseClientFilter } from "@/lib/platform/client-filters";

const now = new Date("2026-12-20T12:00:00Z");
const day = 86_400_000;
const org = (o: Partial<{ createdAt: Date; suspendedAt: Date | null; closureRequestedAt: Date | null }> = {}) => ({
  kind: "production" as const,
  createdAt: new Date(now.getTime() - 30 * day),
  suspendedAt: null,
  closureRequestedAt: null,
  ...o,
});

describe("filtres de la liste des clients", () => {
  it("un filtre inconnu revient à « Tous »", () => {
    expect(parseClientFilter(undefined)).toBe("tous");
    expect(parseClientFilter("n'importe")).toBe("tous");
    expect(parseClientFilter("suspendus")).toBe("suspendus");
  });
  it("une suppression prévue n'est pas comptée deux fois avec les suspendus", () => {
    const planned = org({ suspendedAt: now, closureRequestedAt: now });
    expect(matchesClientFilter(planned, "suppression", now)).toBe(true);
    expect(matchesClientFilter(planned, "suspendus", now)).toBe(false);
    expect(matchesClientFilter(planned, "actifs", now)).toBe(false);
  });
  it("nouveaux : inscrits depuis moins de 7 jours", () => {
    expect(matchesClientFilter(org({ createdAt: new Date(now.getTime() - 2 * day) }), "nouveaux", now)).toBe(true);
    expect(matchesClientFilter(org(), "nouveaux", now)).toBe(false);
  });
  it("compte chaque pastille", () => {
    const c = countClientFilters(
      [org(), org({ suspendedAt: now }), org({ suspendedAt: now, closureRequestedAt: now }), org({ createdAt: now })],
      now,
    );
    expect(c).toEqual({ tous: 4, actifs: 2, nouveaux: 1, suspendus: 1, suppression: 1, internes: 0 });
  });
});
