import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RatingChart } from "@/app/(app)/reputation/rating-chart";
import { Pager } from "@/components/ui/pager";
import { MoisChart, hautEchelle } from "@/app/(app)/clients/analyse/mois-chart";
import type { Figure } from "@/lib/finance";
import { semaineEnMots } from "@/lib/social/rules";

const f = (value: string | null) => ({ value }) as Figure;

describe("Marketing, tour 34", () => {
  it("graphique des clients : échelle ronde avec un milieu entier", () => {
    expect([1, 3, 5, 31, 40, 41, 101].map(hautEchelle)).toEqual([2, 4, 6, 40, 40, 60, 200]);
  });

  it("un mois sans donnée n'a pas de colonne, et le dit", () => {
    const html = renderToStaticMarkup(
      <MoisChart
        mois={[
          { month: "2026-11", newClients: f("7"), returningClients: f("24") },
          { month: "2026-12", newClients: f(null), returningClients: f(null) },
        ]}
      />,
    );
    expect(html.match(/height:/g)).toHaveLength(2);
    expect(html).toContain("Nouveaux : Donnée manquante");
    expect(html).toContain("De retour : 24");
    expect(renderToStaticMarkup(<MoisChart mois={[]} />)).toBe("");
  });

  it("liste repliée sur tous les écrans : la règle vaut aussi hors HACCP (C04-207)", () => {
    expect(readFileSync("src/app/globals.css", "utf8")).toContain(
      '[data-phone-more="closed"][data-more-partout][data-step="10"] ul > li:nth-child(n + 11)',
    );
  });

  it("semaine écrite court, l'année répétée seulement quand elle change", () => {
    expect(semaineEnMots("2026-12-21")).toBe("du 21 au 27 décembre 2026");
    expect(semaineEnMots("2026-11-30")).toBe("du 30 novembre au 6 décembre 2026");
    expect(semaineEnMots("2026-12-28")).toBe("du 28 décembre 2026 au 3 janvier 2027");
  });

  it("courbe des notes : un dessin étroit au téléphone, sans défilement, et un mois vide coupe le tracé (C04-208)", () => {
    const html = renderToStaticMarkup(
      <RatingChart
        points={[
          { month: "2026-10", count: 3, figure: f("4.2") },
          { month: "2026-11", count: 0, figure: f(null) },
          { month: "2026-12", count: 2, figure: f("4.5") },
        ]}
      />,
    );
    expect(html.match(/<svg/g)).toHaveLength(2);
    expect(html).toContain("sm:hidden");
    expect(html).toContain("max-sm:hidden");
    expect(html).not.toContain("overflow-x");
    expect(html.match(/<path/g)).toHaveLength(4);
    expect(html).toContain("novembre 2026 : Donnée manquante");
  });

  it("pages : « Tout afficher » passe dessous au téléphone, pas « Suivant » (C04-209)", () => {
    const html = renderToStaticMarkup(
      <Pager page={1} pages={3} href={(n) => `?p=${n}`} all={{ href: "?tout=1", active: false, pagedHref: "?" }} />,
    );
    expect(html).toMatch(/max-sm:order-last max-sm:basis-full"><a[^>]*href="\?tout=1"/);
  });
});
