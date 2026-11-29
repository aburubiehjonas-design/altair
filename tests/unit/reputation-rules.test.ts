import { describe, expect, it } from "vitest";
import { parseReviewsCsv, replyDraft, reviewFingerprint, reviewStats, sentimentOf } from "@/lib/reputation/rules";

const TODAY = "2026-11-29";

describe("réputation : règles", () => {
  it("indicateurs : moyenne exacte, réponses, négatifs en retard, 90 jours", () => {
    const s = reviewStats([
      { rating: 5, reviewedOn: "2026-11-20", repliedAt: new Date(), source: "google" },
      { rating: 4, reviewedOn: "2026-11-10", repliedAt: null, source: "google" },
      { rating: 1, reviewedOn: "2026-11-25", repliedAt: null, source: "tripadvisor" },
      { rating: 2, reviewedOn: "2026-11-28", repliedAt: null, source: "google" },
      { rating: 3, reviewedOn: "2026-07-01", repliedAt: null, source: "google" },
    ], TODAY);
    expect(s).toMatchObject({ count: 5, average: "3.0", responseRatePct: 20, unanswered: 4, lateNegative: 1, average90: "3.0", averagePrevious90: "3.0", count90: 4 });
    expect(s.distribution.map((d) => d.count)).toEqual([1, 1, 1, 1, 1]);
    expect(s.bySource.find((x) => x.source === "google")).toMatchObject({ count: 4, average: "3.5" });
    expect(reviewStats([], TODAY)).toMatchObject({ average: null, responseRatePct: null });
  });

  it("brouillon de réponse selon la note, prénom seulement", () => {
    expect(sentimentOf(2)).toBe("negatif");
    const neg = replyDraft({ rating: 1, author: "Marie Dupont", text: "Froid" }, "Le Bistrot", "L'équipe du Bistrot");
    expect(neg).toMatch(/^Bonjour Marie,/);
    expect(neg).toMatch(/désolés/);
    expect(replyDraft({ rating: 5, author: null, text: null }, "Le Bistrot", "L'équipe")).toMatch(/^Bonjour,\n\nMerci beaucoup/);
  });

  it("import CSV : colonnes à la française, erreurs par ligne, source par défaut", () => {
    const csv = "Date;Note;Auteur;Commentaire;Plateforme\n25/11/2026;5;Paul;Excellent;Tripadvisor\n2026-11-26;6;Léa;Trop;\n31/02/2026;4;X;Y;\n2026-11-27;4,0;;Bien;\n";
    const r = parseReviewsCsv(csv, "google", TODAY);
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({ reviewedOn: "2026-11-25", rating: 5, source: "tripadvisor", author: "Paul" });
    expect(r.rows[1]).toMatchObject({ reviewedOn: "2026-11-27", rating: 4, source: "google", author: null });
    expect(r.errors.map((e) => e.line)).toEqual([3, 4]);
    expect(parseReviewsCsv("auteur;texte\nA;B\n", "google", TODAY).errors[0]!.message).toMatch(/date/);
    expect(reviewFingerprint(r.rows[0]!)).toBe(reviewFingerprint({ ...r.rows[0]!, text: "  excellent " }));
  });
});
