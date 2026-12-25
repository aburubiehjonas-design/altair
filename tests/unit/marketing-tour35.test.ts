import { describe, expect, it } from "vitest";
import { oldReviewsAsk } from "@/lib/reputation/anciens-avis";

const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");
describe("« Répondre aux anciens avis » annonce ce qui part vraiment (appli MARKETING, tour 35)", () => {
  it("tout est dans l'aperçu : le nombre exact", () => {
    const a = oldReviewsAsk({ ready: 12, held: 3, examined: 15, total: 15 });
    expect(a).toEqual({
      show: true,
      submit: "Publier les 12 réponses prêtes",
      confirm: "Publier sur Google 12 réponses ? Les 3 avis à relire attendront.",
    });
    const un = oldReviewsAsk({ ready: 1, held: 1, examined: 2, total: 2 });
    expect(un.submit).toBe("Publier la réponse prête");
    expect(un.confirm).toBe("Publier sur Google 1 réponse ? L'avis à relire attendra.");
    expect(oldReviewsAsk({ ready: 2, held: 0, examined: 2, total: 2 }).confirm).toBe("Publier sur Google 2 réponses ?");
    expect(oldReviewsAsk({ ready: 0, held: 4, examined: 4, total: 4 }).show).toBe(false);
  });
  it("plus d'avis que l'aperçu : la question dit que les autres partent aussi", () => {
    const a = oldReviewsAsk({ ready: 280, held: 20, examined: 300, total: 1200 });
    expect(a.submit).toBe("Publier toutes les réponses prêtes");
    expect(plain(a.confirm)).toBe(
      "Répondre sur Google aux 1 200 anciens avis ? L'aperçu porte sur les 300 plus récents : 280 réponses prêtes. " +
        "Les réponses prêtes des 900 autres avis partiront aussi, sans aperçu. Les avis à relire attendront.",
    );
    // Aucune prête parmi les plus récents : les autres peuvent l'être, le bouton reste.
    expect(oldReviewsAsk({ ready: 0, held: 300, examined: 300, total: 301 }).show).toBe(true);
  });
});
