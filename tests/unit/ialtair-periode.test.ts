import { describe, expect, it } from "vitest";
import { comparisonPeriod } from "@/lib/finance/profit";
import { yearCompareMode } from "@/lib/services/team/my-money";
import { comparaisons, lirePeriode, periodeParDefaut, periodeTexte } from "@/lib/ialtair/periode";
import { normaliser } from "@/lib/ialtair/texte";

const TODAY = "2026-12-23"; // mercredi
const lire = (q: string, futur = false) => {
  const p = lirePeriode(normaliser(q), TODAY, futur);
  return p ? `${p.period.from} ${p.period.to}` : null;
};

describe("période écrite dans une question", () => {
  it.each([
    ["hier", "2026-12-22 2026-12-22"],
    ["avant-hier", "2026-12-21 2026-12-21"],
    ["samedi", "2026-12-19 2026-12-19"],
    // En cours : arrêtée à hier soir, jamais une journée à moitié faite.
    ["cette semaine", "2026-12-21 2026-12-22"],
    ["la semaine dernière", "2026-12-14 2026-12-20"],
    ["ce mois-ci", "2026-12-01 2026-12-22"],
    ["le mois dernier", "2026-11-01 2026-11-30"],
    ["en novembre", "2026-11-01 2026-11-30"],
    ["octobre 2025", "2025-10-01 2025-10-31"],
    ["du 1er au 15 novembre", "2026-11-01 2026-11-15"],
    ["du 15/11 au 20/11", "2026-11-15 2026-11-20"],
    ["les 7 derniers jours", "2026-12-16 2026-12-22"],
    ["2025", "2025-01-01 2025-12-31"],
    ["le 14 juillet", "2026-07-14 2026-07-14"],
    // CA15-20 : plusieurs jours d'une semaine nommée, et non le dernier seul.
    ["du mardi au jeudi de la semaine dernière", "2026-12-15 2026-12-17"],
    ["entre mardi et jeudi de la semaine dernière", "2026-12-15 2026-12-17"],
    ["du lundi au mercredi de cette semaine", "2026-12-21 2026-12-22"],
    ["la 3ème semaine d'octobre", "2026-10-15 2026-10-21"],
    ["le dernier week-end de novembre", "2026-11-28 2026-11-29"],
    ["le 2e week-end de novembre", "2026-11-14 2026-11-15"],
    ["la même période l'an dernier", "2025-12-01 2025-12-22"],
  ])("%s", (q, attendu) => {
    expect(lire(q)).toBe(attendu);
  });

  it("sans période : rien n'est deviné, la valeur par défaut le dit", () => {
    expect(lire("quel est mon ca")).toBeNull();
    expect(periodeParDefaut("mois", TODAY)).toMatchObject({ parDefaut: true, nature: "mois" });
    // Début de mois : le mois terminé, pas deux jours de ventes.
    expect(periodeParDefaut("mois", "2027-01-03").period).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });

  it("question tournée vers l'avenir : le prochain samedi, pas le dernier", () => {
    expect(lire("samedi", true)).toBe("2026-12-26 2026-12-26");
    expect(lire("la semaine prochaine", true)).toBe("2026-12-28 2027-01-03");
  });

  it("comparaisons de même durée", () => {
    const c = comparaisons(lirePeriode("hier", TODAY)!);
    expect(c.avant).toEqual({ from: "2026-12-15", to: "2026-12-15" });
    expect(c.an).toEqual({ from: "2025-12-23", to: "2025-12-23" });
    const m = comparaisons(lirePeriode("ce mois", TODAY)!);
    expect(m.avant).toEqual({ from: "2026-11-01", to: "2026-11-22" });
  });

  it("un an avant : même règle que les pages (C19-176)", () => {
    for (const q of ["ce mois", "week end dernier", "cette annee", "mois dernier", "novembre"]) {
      const p = lirePeriode(q, TODAY)!;
      const page = comparisonPeriod(p.period, yearCompareMode(p.period));
      const c = comparaisons(p);
      expect(p.nature === "annee" ? c.avant : c.an, q).toEqual(page);
    }
  });

  it("un week-end se compare à des week-ends (C19-171)", () => {
    const c = comparaisons(lirePeriode("week end dernier", TODAY)!);
    expect(c.avant).toEqual({ from: "2026-12-12", to: "2026-12-13" });
    expect(c.an).toEqual({ from: "2025-12-20", to: "2025-12-21" });
    expect(c.avantDit).toBe("Mêmes jours, la semaine d'avant");
  });

  it("une date impossible n'est pas une période", () => {
    expect(lire("le 31/02")).toBeNull();
  });
  it("en toutes lettres", () => {
    expect(periodeTexte({ from: "2026-12-22", to: "2026-12-22" })).toBe("mardi 22 décembre 2026");
    expect(periodeTexte({ from: "2026-11-01", to: "2026-11-30" })).toBe("novembre 2026");
  });
});

describe("des dates écrites gagnent sur le nom de la saison (CA15-78)", () => {
  it.each([
    ["conges d ete on ferme du 1er au 21 aout", "2026-08-01", "2026-08-21"],
    ["vacances d hiver du 3 au 9 fevrier", "2026-02-03", "2026-02-09"],
    ["ca de l ete du 1er au 15 juillet", "2026-07-01", "2026-07-15"],
    ["ca a la toussaint", "2026-11-01", "2026-11-01"],
    ["ca de l armistice", "2026-11-11", "2026-11-11"],
    ["ca de cet ete", "2026-06-21", "2026-09-21"],
  ])("%s", (texte, from, to) => expect(lirePeriode(texte, "2026-12-24")!.entiere).toEqual({ from, to }));
});
