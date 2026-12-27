import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { AvisParMois, Publications } from "@/app/(app)/marketing-aujourdhui/aujourdhui-parties";

type Tendance = Parameters<typeof AvisParMois>[0]["trend"];
type Jour = Parameters<typeof Publications>[0]["t"];
const mois = (n: number) => ["2026-11", "2026-12"].map((month) => ({ month, n }));

// Vu dans l'application le 27/12/2026 : un restaurant sans fiche Google lisait « 0 » partout.
describe("Marketing › Aujourd'hui, rien d'inventé ni de caché", () => {
  it("avis par mois : jamais lus, « Donnée manquante » ; lus, un vrai zéro reste (C12-301)", () => {
    const page = (complete: boolean | null, n: number) =>
      renderToStaticMarkup(
        <AvisParMois trend={{ months: mois(n), complete, change: null, message: "" } satisfies Tendance} e="e=x" />,
      );
    expect(page(null, 0)).toContain("Donnée manquante");
    expect(page(true, 0)).toContain("nov.");
    expect(page(null, 3)).toContain("nov.");
  });

  it("publications au-delà de trois : annoncées, avec un lien par réseau (C12-302)", () => {
    const t = {
      posts: [],
      toApprove: 0,
      morePosts: 4,
      morePostsOn: [
        { network: "facebook", day: "2027-01-02" },
        { network: "instagram", day: "2026-12-31" },
      ],
    };
    const page = renderToStaticMarkup(<Publications t={t as Partial<Jour> as Jour} e="e=x" />);
    expect(page).toContain("4 autres à voir sur");
    expect(page).toContain('href="/facebook?e=x&amp;w=2027-01-02"');
    expect(page).toContain('href="/instagram?e=x&amp;w=2026-12-31"');
  });
});
