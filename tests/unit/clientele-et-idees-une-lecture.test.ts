import { afterEach, describe, expect, it, vi } from "vitest";
import { analyzeClients, honoredCovers } from "@/lib/customers/analytics";
import * as rules from "@/lib/marketing/rules";
import { mentionsMoment, momentIn, quotesReview, reviewIn } from "@/lib/social/deja-dit";
import { mentionsSubject, spokenText, subjectIn } from "@/lib/social/insights";

afterEach(() => vi.restoreAllMocks());

describe("C10-142 : analyse des clients et idées de publication, chaque texte et chaque date lus une fois", () => {
  it("les écarts entre visites restent exacts, changements d'heure et 29 février compris, sans relire les dates par client", () => {
    const days = ["2024-02-28", "2024-02-29", "2024-03-01", "2024-03-31", "2024-04-01", "2024-10-27", "2024-10-28"];
    const spy = vi.spyOn(rules, "daysBetween");
    const rows = Array.from({ length: 200 }, (_, i) =>
      days.map((day) => ({ customerId: `c${i}`, day, status: "terminee", covers: 2 })),
    ).flat();
    const a = analyzeClients(rows, "2024-11-30");
    expect(a.gapsDays).toHaveLength(200 * 6);
    expect(a.gapsDays.slice(0, 6)).toEqual([1, 1, 30, 1, 209, 1]);
    expect(a.monthly.find((m) => m.month === "2024-10")).toEqual({
      month: "2024-10",
      newClients: 0,
      returningClients: 200,
      visits: 400,
    });
    // Une fois par date, plus une fois par client pour la dernière visite.
    expect(spy.mock.calls.length).toBeLessThanOrEqual(days.length + 200);
  });

  it("les couverts honorés comptés seuls sont ceux de l'analyse complète", () => {
    const statuses = ["terminee", "arrivee", "no_show", "annulee"];
    const days = ["2025-11-30", "2025-12-01", "2026-05-02", "2026-11-30", "2026-12-01"];
    const rows = days.flatMap((day, i) =>
      statuses.map((status, j) => ({ customerId: `c${j % 2}`, day, status, covers: 1 + i * 4 + j })),
    );
    expect(honoredCovers(rows, "2026-11-30")).toBe(analyzeClients(rows, "2026-11-30").coversInWindow);
    expect(honoredCovers(rows, "2026-11-30")).toBe(5 + 6 + 9 + 10 + 13 + 14);
  });

  it("un texte préparé une fois donne la même réponse que le texte lu à chaque question", () => {
    const captions = [
      "Bœuf bourguignon ce midi !",
      "Vive la Chandeleur…",
      "",
      "« Un accueil parfait et des plats délicieux »",
    ];
    for (const c of captions) {
      const t = spokenText(c);
      for (const s of ["Bœuf bourguignon", "la Chandeleur", "Le", "bourg", "l'accueil"])
        expect(subjectIn(t, s), `${c} / ${s}`).toBe(mentionsSubject(c, s));
      for (const m of ["chandeleur-2026", "inconnu"]) expect(momentIn(t, m)).toBe(mentionsMoment(c, m));
      expect(reviewIn(t, "Un accueil parfait et des plats")).toBe(quotesReview(c, "Un accueil parfait et des plats"));
    }
    expect(subjectIn(spokenText(captions[0]!), "Bœuf bourguignon")).toBe(true);
    expect(momentIn(spokenText(captions[1]!), "chandeleur-2026")).toBe(true);
    expect(reviewIn(spokenText(captions[3]!), "Un accueil parfait et des plats")).toBe(true);
  });
});
