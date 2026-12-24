import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Audit 360°, chantier 11, lot 18 : 45 liens « #… » suivis ; 8 arrivaient sous le bandeau ou hors de l'écran. */
describe("un lien vers un endroit précis montre cet endroit", () => {
  const lit = (f: string) => readFileSync(f, "utf8");

  it("laisse la place du bandeau fixe au-dessus de toute cible", () => {
    expect(lit("src/app/globals.css")).toMatch(/main :is\([^)]*\[id\]\) \{ scroll-margin-top: 5rem; \}/);
  });

  it.each(["src/app/(app)/rh/transports/page.tsx", "src/app/(app)/rh/bande-heures/page.tsx"])(
    "descend jusqu'au panneau qu'on vient d'ouvrir : %s",
    (f) => {
      const liens = lit(f).split("<Link").slice(1);
      const versPanneau = liens.map((l) => l.split(">")[0] ?? "").filter((l) => /#panneau|link\(e\.id/.test(l));
      expect(versPanneau.length).toBeGreaterThan(0);
      for (const l of versPanneau) expect(l).not.toContain("scroll={false}");
    },
  );

  it("ouvre la partie repliée qui contient la cible", () => {
    expect(lit("src/components/shell/keep-folds.tsx")).toContain("window.location.hash.slice(1)");
  });
});
