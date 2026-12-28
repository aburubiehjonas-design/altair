/** Audit 360°, chantier 04, tour 136 (C04-392) : ce que dit la liste des avis quand l'avis n'existe plus chez Google. */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GoogleReplyBadge } from "@/app/(app)/reputation/ui";
import { REVIEW_GONE } from "@/lib/google/moderation";
import { reviewFigures } from "@/lib/reputation/figures";
import { reviewStats } from "@/lib/reputation/rules";

const pub = { scheduledFor: null, nextAttemptAt: null };

describe("avis supprimé de Google", () => {
  it("dit « Avis supprimé de Google », avec ou sans réponse envoyée", () => {
    const html = (status: string, googleReplyState: string | null, lastError: string | null) =>
      renderToStaticMarkup(<GoogleReplyBadge origin={null} pub={{ ...pub, status, googleReplyState, lastError }} />);
    expect(html("skipped", null, REVIEW_GONE)).toContain("Avis supprimé de Google");
    expect(html("published", "DELETED", REVIEW_GONE)).toContain("Avis supprimé de Google");
    // La réponse seule a disparu : l'avis est toujours là.
    expect(html("published", "DELETED", null)).toContain("Plus sur Google");
  });

  it("n'attend plus de réponse, sans embellir le taux de réponse", () => {
    const avis = { rating: 1, reviewedOn: "2026-12-01", repliedAt: null, source: "google" };
    const stats = reviewStats(
      [
        { ...avis, gone: true },
        { ...avis, repliedAt: new Date() },
      ],
      "2026-12-28",
    );
    expect(stats).toMatchObject({ unanswered: 0, lateNegative: 0, replied: 1 });
    expect(reviewFigures(stats, "2026-12-28", false).responseRate.value).toBe("50.0");
  });
});
