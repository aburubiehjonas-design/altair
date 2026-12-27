import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lirePage } from "../lire-page";

/** Audit 360°, chantier 11, lot 18 : 45 liens « #… » suivis ; 8 arrivaient sous le bandeau ou hors de l'écran. */
describe("un lien vers un endroit précis montre cet endroit", () => {
  const lit = (f: string) => readFileSync(f, "utf8");

  it("laisse la place du bandeau fixe au-dessus de toute cible", () => {
    expect(lit("src/app/globals.css")).toMatch(/main :is\([^)]*\[id\]\) \{ scroll-margin-top: 5rem; \}/);
  });

  it.each(["src/app/(app)/rh/transports/page.tsx", "src/app/(app)/rh/bande-heures/page.tsx"])(
    "descend jusqu'au panneau qu'on vient d'ouvrir : %s",
    (f) => {
      const liens = lirePage(f).split("<Link").slice(1);
      const versPanneau = liens.map((l) => l.split(">")[0] ?? "").filter((l) => /#panneau|link\(e\.id/.test(l));
      expect(versPanneau.length).toBeGreaterThan(0);
      for (const l of versPanneau) expect(l).not.toContain("scroll={false}");
    },
  );

  it("ouvre la partie repliée qui contient la cible", () => {
    // La recherche de la cible est partagée avec le bas des longues pages (Ensuite), vérifiée dans « ensuite ».
    expect(lit("src/components/shell/keep-folds.tsx")).toContain("montreCible(cible)");
    expect(lit("src/lib/web/ancre.ts")).toContain("window.location.hash.slice(1)");
  });

  it("ouvre la cible quand elle est elle-même repliée (Connexions : « Relier » un compte, C07-101)", () => {
    expect(lit("src/components/shell/keep-folds.tsx")).toContain("cible instanceof HTMLDetailsElement ||");
    expect(lit("src/app/(app)/administration/connexions/page.tsx")).toContain("<details id={`cx-${id}`}");
  });

  it.each([
    ["src/app/(app)/reputation/page.tsx", "#theme-choisi`", 'id="theme-choisi"'],
    ["src/app/(app)/administratif/postes/nouvelle/page.tsx", "#fiche`", 'id="fiche"'],
    ["src/app/(app)/haccp/equipements/page.tsx", "#modifier`", 'id="modifier"'],
    ["src/app/(app)/haccp/nuisibles/page.tsx", 'href="#contrat"', 'id="contrat"'],
    ["src/app/(app)/haccp/laboratoire/page.tsx", 'href="#contrat"', 'id="contrat"'],
  ])("montre ce qui vient de s'ouvrir plus haut ou plus bas : %s", (f, lien, cible) => {
    expect(lirePage(f)).toContain(lien);
    expect(lirePage(f)).toContain(cible);
  });

  it("« Pour démarrer » mène au formulaire de l'attestation, pas en haut de la page (appli HACCP, tour 87)", () => {
    expect(lit("src/lib/haccp/starter.ts")).toContain("/haccp/personnel${query}#attestation`");
    expect(lit("src/app/(app)/haccp/personnel/page.tsx")).toContain('id="attestation"');
  });

  it("descend à la fiche du métier choisi sur le site, au téléphone", () => {
    expect(lit("src/components/site/explorers.tsx")).toContain("fiche.current?.scrollIntoView");
  });
});
