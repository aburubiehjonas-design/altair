/** Refonte de l'administration ALTAIR (v0.660) : filtres de la liste des clients. */
import { describe, expect, it } from "vitest";
import {
  countClientFilters,
  matchesClientFilter,
  matchesNumber,
  parseClientFilter,
} from "@/lib/platform/client-filters";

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
    expect(c).toEqual({
      tous: 4,
      actifs: 2,
      nouveaux: 1,
      "a-confirmer": 0,
      inactifs: 0,
      suspendus: 1,
      suppression: 1,
      internes: 0,
    });
  });
  it("inscription non confirmée : jamais un client suspendu (C14-265)", () => {
    const m = (o: object) => matchesClientFilter({ ...org(), ...o }, "a-confirmer", now);
    expect(m({ ownerUnconfirmed: true })).toBe(true);
    expect(m({ ownerUnconfirmed: false })).toBe(false);
    expect(m({ ownerUnconfirmed: true, suspendedAt: now })).toBe(false);
  });
  it("sans action depuis 30 jours : client ouvert, inscrit depuis 30 jours au moins (C14-244)", () => {
    const m = (o: object) => matchesClientFilter({ ...org(), ...o }, "inactifs", now);
    expect(m({ active30: false })).toBe(true);
    expect(m({ active30: true })).toBe(false);
    // Activité non mesurée : jamais présentée comme une absence d'activité.
    expect(m({})).toBe(false);
    expect(m({ active30: false, createdAt: new Date(now.getTime() - 29 * day) })).toBe(false);
    expect(m({ active30: false, suspendedAt: now })).toBe(false);
    expect(m({ active30: false, closureRequestedAt: now })).toBe(false);
    expect(m({ active30: false, kind: "test" })).toBe(false);
  });
});

describe("retrouver un client par un numéro (C14-245)", () => {
  const phones = ["+33 6 12 34 56 78"],
    numbers = ["732829320", "73282932000074"];
  it.each(["06 12 34 56 78", "+33612345678", "0033 6 12 34 56 78", "+33 (0)6 12 34 56 78", "06.12.34", "5678"])(
    "téléphone « %s »",
    (q) => expect(matchesNumber(q, phones, [])).toBe(true),
  );
  it.each(["732 829 320", "732 829 320 00074"])("SIREN ou SIRET « %s »", (q) =>
    expect(matchesNumber(q, [], numbers)).toBe(true),
  );
  it.each(["123", "75011 Paris", "07 12 34 56 78", "", "Chez 5678"])("« %s » ne trouve rien", (q) =>
    expect(matchesNumber(q, phones, numbers)).toBe(false),
  );
});
