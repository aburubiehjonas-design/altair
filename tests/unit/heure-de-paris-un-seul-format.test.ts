import { afterEach, describe, expect, it, vi } from "vitest";
import { searchDocuments } from "@/app/(app)/administratif/documents/page-donnees";
import { shelfText } from "@/lib/haccp/kitchen-labels";
import * as lecture from "@/lib/administratif/read-document";
import { parisInstant } from "@/lib/reservations/rules";

vi.mock("server-only", () => ({}));
afterEach(() => vi.restoreAllMocks());

describe("C10-143 : heure de Paris et recherche de documents sans travail refait", () => {
  it("l'heure de Paris reste juste, changements d'heure compris, avec un seul format préparé", () => {
    parisInstant("2026-01-01", "12:00");
    const cree = vi.spyOn(Intl, "DateTimeFormat");
    const iso = (d: string, t: string, n = false) => parisInstant(d, t, n).toISOString();
    expect(iso("2026-01-15", "20:00")).toBe("2026-01-15T19:00:00.000Z");
    expect(iso("2026-07-15", "20:00")).toBe("2026-07-15T18:00:00.000Z");
    expect(iso("2026-03-29", "01:30")).toBe("2026-03-29T00:30:00.000Z");
    expect(iso("2026-03-29", "03:30")).toBe("2026-03-29T01:30:00.000Z");
    expect(iso("2026-10-25", "01:30")).toBe("2026-10-24T23:30:00.000Z");
    expect(iso("2026-10-25", "03:30")).toBe("2026-10-25T02:30:00.000Z");
    expect(iso("2026-12-31", "00:30", true)).toBe("2026-12-31T23:30:00.000Z");
    for (let i = 0; i < 100; i++) parisInstant("2026-07-15", "20:00");
    expect(cree).not.toHaveBeenCalled();
  });

  it("la date d'une étiquette est celle de Paris, pas celle du serveur", () => {
    const l = { dlc: "2026-07-20", originalDlc: "2026-07-20", shelfLifeDays: 5 };
    // 23 h 30 à Paris le 15, puis 0 h 30 le 16 : la date d'origine ne l'emporte que dans le second cas.
    expect(shelfText({ ...l, producedAt: new Date("2026-07-15T21:30:00Z") })).toBe("J+5");
    expect(shelfText({ ...l, producedAt: new Date("2026-07-15T22:30:00Z") })).toBe("date d'origine");
  });

  it("sans recherche, tous les documents répondent sans être relus ; avec un mot, seuls les bons", () => {
    const doc = (id: string, title: string) => ({ id, title, fileName: null, party: null, reference: null });
    const piece = (code: string, label: string) => ({ code, label, hint: "", docs: [doc(code, label)] });
    const base = {
      all: [piece("a", "Contrat Sacem"), piece("b", "Bail")] as never,
      archives: [doc("c", "Ancien bail")] as never,
      inside: new Map(),
      extras: new Map(),
    };
    const relu = vi.spyOn(lecture, "plain");
    const tout = searchDocuments({ ...base, words: [] });
    expect([tout.found.length, tout.foundArchives.length, tout.byContent.length]).toEqual([2, 1, 0]);
    expect(relu).not.toHaveBeenCalled();
    const bail = searchDocuments({ ...base, words: ["bail"] });
    expect([bail.found.map((x) => x.code), bail.foundArchives.length, bail.byContent.length]).toEqual([["b"], 1, 0]);
  });
});
