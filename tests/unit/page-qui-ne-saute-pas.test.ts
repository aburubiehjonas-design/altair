import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DeuxColonnes } from "@/components/ui/deux-colonnes";

/** Audit 360 chantier 11, tour 77 : la page ne bouge plus sous le doigt pendant qu'elle se charge. */
const lire = (f: string) => readFileSync(f, "utf8");

describe("la page ne saute pas pendant le chargement", () => {
  it("animations réduites : la taille du texte et la marge de la page s'appliquent d'un coup", () => {
    const css = lire("src/app/globals.css");
    const bloc = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)")).split("\n}")[0]!;
    expect(bloc).toMatch(/html, body \{ transition-property: none !important; \}/);
  });

  it("un formulaire de modification affiché en premier est aussi écrit en premier dans la page", () => {
    for (const f of ["src/app/(app)/haccp/equipements/page.tsx", "src/app/(app)/haccp/nettoyage/plan/page.tsx"]) {
      const s = lire(f);
      expect(s, f).toMatch(
        /\{(?:addFirst|modification) && formulaires?\}[\s\S]*\{!(?:addFirst|modification) && formulaires?\}/,
      );
      expect(s, f).not.toMatch(/"order-first|xl:order-last/);
    }
  });

  it("une colonne montrée en premier sur téléphone est aussi écrite en premier (C11-159)", () => {
    const rendu = (droiteDabord: boolean) =>
      renderToStaticMarkup(createElement(DeuxColonnes, { gauche: "réglages", droite: "liste", droiteDabord }));
    expect(rendu(true).indexOf("liste")).toBeLessThan(rendu(true).indexOf("réglages"));
    expect(rendu(false).indexOf("liste")).toBeGreaterThan(rendu(false).indexOf("réglages"));
    // Sur grand écran, la liste reste à droite dans les deux cas.
    for (const h of [rendu(true), rendu(false)]) expect(h).toMatch(/xl:col-start-2 xl:row-start-1">liste/);
    for (const f of [
      "src/app/(app)/reservations-google/liste.tsx",
      "src/app/(app)/administration/etablissements/[id]/supprimer/page.tsx",
      "src/app/(app)/administration/societes/[id]/supprimer/page.tsx",
    ])
      expect(lire(f), f).not.toMatch(/order-first/);
  });

  it("l'attente « Vérification du lien » réserve la place de la réponse", () => {
    for (const f of [
      "src/app/bienvenue/welcome-form.tsx",
      "src/app/reinitialiser/reset-form.tsx",
      "src/app/inscription/confirmer/confirm-box.tsx",
    ])
      expect(lire(f), f).toMatch(
        /role="status" className="min-h-(?:72|96) [^"]*">\s+(?:Vérification|Lecture) du lien…/,
      );
  });
});
