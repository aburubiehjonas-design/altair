import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ScopeFilter } from "@/components/shell/period-filter";
import { ecrirePlages, HorairesPage, lirePlages } from "@/components/social/horaires-page";
import { StatsCartes } from "@/components/social/stats-cartes";
import { pageHoursFrom } from "@/lib/services/marketing/social-page";

/** Audit 360°, chantier 04, tours 190 à 192 : pages les moins bien notées, regardées à l'œil. */
describe("horaires de la page Facebook choisis au lieu d'être écrits (C04-452)", () => {
  it("un jour non touché repart mot pour mot : le serveur le reconnaît comme inchangé", () => {
    for (const v of ["", "12:00-14:30", "12:00-14:30 19:00-00:00", "00:00-00:00"])
      expect(ecrirePlages(lirePlages(v))).toBe(v);
    const html = renderToStaticMarkup(
      h(HorairesPage, {
        jours: [
          { code: "mon", nom: "Lundi", valeur: "12:00-14:30 19:00-22:30" },
          { code: "tue", nom: "Mardi", valeur: "" },
        ],
      }),
    );
    expect(html).toContain('name="h_mon" value="12:00-14:30 19:00-22:30"');
    expect(html).toContain('name="h_tue" value=""');
    expect(html).toContain("Fermé");
    expect(html.match(/type="time"/g)).toHaveLength(4);
    expect(html).toContain("Comme lundi toute la semaine");
  });
  it("ce que l'écran envoie est compris par le serveur", () => {
    expect(
      pageHoursFrom({
        mon: ecrirePlages([
          { o: "12:00", c: "14:30" },
          { o: "19:00", c: "00:00" },
        ]),
        tue: ecrirePlages([]),
      }),
    ).toEqual({ mon_1_open: "12:00", mon_1_close: "14:30", mon_2_open: "19:00", mon_2_close: "00:00" });
  });
  it("lecture seule : ni ajout ni retrait", () => {
    const html = renderToStaticMarkup(
      h(HorairesPage, { jours: [{ code: "mon", nom: "Lundi", valeur: "12:00-14:30" }], disabled: true }),
    );
    expect(html).not.toContain("<button");
  });
});

describe("statistiques au téléphone (C04-453)", () => {
  const post = (id: string, networks: string[], stats: object) => ({
    id,
    networks,
    stats,
    kind: "photo",
    day: "2026-12-03",
    time: "12:00",
    caption: `Texte ${id}`,
    visualTitle: null,
    external: {},
  });
  it("une publication parue sur deux réseaux tient dans une seule carte", () => {
    const deux = post("a", ["instagram", "facebook"], {
      instagram: { views: 180, reach: 120 },
      facebook: { reach: 80 },
    });
    const seule = post("b", ["instagram"], { instagram: { views: 1500 } });
    const html = renderToStaticMarkup(
      h(StatsCartes, {
        lignes: [
          { p: deux, n: "instagram" },
          { p: deux, n: "facebook" },
          { p: seule, n: "instagram" },
        ] as unknown as Parameters<typeof StatsCartes>[0]["lignes"],
      }),
    );
    expect(html.match(/<li/g)).toHaveLength(2);
    expect(html.match(/<table/g)).toHaveLength(1);
    expect(html).toContain("180");
    expect(html).toContain("80");
    expect(html).toContain("Donnée manquante");
    expect(html).toContain("1\u202f500");
  });
});

describe("pastilles de période", () => {
  it("le 30 du mois, une seule pastille est allumée quand deux périodes couvrent les mêmes dates", () => {
    const html = renderToStaticMarkup(
      h(ScopeFilter, {
        establishments: [],
        selected: "all",
        from: "2026-12-01",
        to: "2026-12-30",
        action: "/x",
        today: "2026-12-30",
      }),
    );
    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
  });
});
