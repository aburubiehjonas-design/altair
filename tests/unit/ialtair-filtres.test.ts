import { describe, expect, it } from "vitest";
import {
  achatDemande,
  chezQui,
  estFamille,
  fournisseursDemandes,
  ligneCorrespond,
  produitDeSuite,
  stockDemande,
} from "@/lib/ialtair/filtres";
import { lirePeriode, periodeRelative, seulementPeriode } from "@/lib/ialtair/periode";
import { evolution } from "@/lib/ialtair/reponse";
import { separerComparaison } from "@/lib/services/steering/ialtair-sites";
import { normaliser } from "@/lib/ialtair/texte";

const TODAY = "2026-12-23";
const n = normaliser;

describe("ce que vise une question d'achat ou de stock", () => {
  it("achats : famille ou produit, jamais une période ni un mot général", () => {
    for (const [q, mot] of [
      ["combien j'ai dépensé en viande ce mois-ci", "viande"],
      ["achats de poisson en novembre", "poisson"],
      ["combien de beurre on a acheté", "beurre"],
      ["combien j'ai acheté ce mois-ci", null],
      ["achats de novembre", null],
      ["achats de marchandises", null],
      ["achats du mois dernier", null],
      ["combien j'ai dépensé en novembre", null],
    ] as const)
      expect(achatDemande(n(q)), q).toBe(mot);
  });
  it("stock", () => {
    for (const [q, mot] of [
      ["il me reste du beurre ?", "beurre"],
      ["combien de farine il reste", "farine"],
      ["stock de vin", "vin"],
      ["stock de sécurité", null],
      ["quels produits sont en rupture", null],
      ["valeur du stock", null],
    ] as const)
      expect(stockDemande(n(q)), q).toBe(mot);
  });
  it("fournisseurs : un mot propre, pas un mot commun", () => {
    const noms = ["Metro Nanterre", "Cave de Paris", "Maison Fictive"];
    expect(fournisseursDemandes(n("achats metro"), noms)).toEqual(["Metro Nanterre"]);
    expect(fournisseursDemandes(n("et chez la cave ?"), noms)).toEqual(["Cave de Paris"]);
    expect(fournisseursDemandes(n("achats de la maison à paris"), noms)).toEqual([]);
    expect(chezQui(n("combien je dois chez Metro"))).toBe("metro");
    expect(chezQui(n("qui travaille chez nous"))).toBeNull();
  });
  it("familles reconnues au nom des produits", () => {
    const ligne = (nom: string, categorie = "food") => ({ nom, famille: null, categorie });
    expect(ligneCorrespond(ligne("Bœuf haché 15 %"), "viande")).toBe(true);
    expect(ligneCorrespond(ligne("Pommes de terre"), "legumes")).toBe(true);
    expect(ligneCorrespond(ligne("Pommes de terre"), "fruits")).toBe(false);
    expect(ligneCorrespond(ligne("Vinaigre"), "alcool")).toBe(false);
    expect(ligneCorrespond(ligne("Café", "beverage"), "boissons")).toBe(true);
    expect(estFamille("viande")).toBe(true);
    expect(estFamille("beurre")).toBe(false);
  });
  it("« et le vin ? »", () => {
    expect(produitDeSuite("et le vin")).toBe("vin");
    expect(produitDeSuite("et en poisson")).toBe("poisson");
    expect(produitDeSuite("et le mois dernier")).toBeNull();
    expect(produitDeSuite("et pour tous les produits")).toBeNull();
  });
});

describe("périodes d'une conversation", () => {
  const decale = (base: string, q: string) => {
    const t = periodeRelative(n(q), lirePeriode(base, TODAY)!);
    const p = t && lirePeriode(t, TODAY)!.entiere;
    return p ? `${p.from} ${p.to}` : null;
  };
  it("« depuis septembre » va jusqu'à aujourd'hui, et non ce seul mois", () => {
    expect(lirePeriode("depuis septembre", TODAY)!.entiere).toEqual({ from: "2026-09-01", to: TODAY });
    expect(lirePeriode("depuis janvier", TODAY)!.period.from).toBe("2026-01-01");
    expect(lirePeriode("depuis novembre 2025", TODAY)!.period.from).toBe("2025-11-01");
    expect(lirePeriode("depuis novembre", "2026-02-10")!.period.from).toBe("2025-11-01");
  });
  it("décalage depuis la réponse d'avant", () => {
    expect(decale("semaine derniere", "et la semaine d'avant ?")).toBe("2026-12-07 2026-12-13");
    expect(decale("de lundi a mercredi", "et la semaine d'avant ?")).toBe("2026-12-14 2026-12-16");
    expect(decale("novembre", "et le mois d'après ?")).toBe("2026-12-01 2026-12-31");
    expect(decale("janvier", "et le mois précédent ?")).toBe("2025-12-01 2025-12-31");
    expect(decale("en 2026", "et l'année d'avant ?")).toBe("2025-01-01 2025-12-31");
    expect(decale("hier", "et l'an dernier ?")).toBe("2025-12-22 2025-12-22");
    expect(decale("semaine derniere", "et l'an dernier ?")).toBe("2025-12-15 2025-12-21");
    expect(decale("hier", "et le lendemain ?")).toBe("2026-12-23 2026-12-23");
    expect(decale("en 2026", "et la semaine d'avant ?")).toBeNull();
    expect(decale("hier", "et samedi ?")).toBeNull();
  });
  it("« la semaine du 7 décembre » est une semaine, pas un jour", () => {
    expect(lirePeriode("ca de la semaine du 7 decembre", TODAY)!.entiere).toEqual({
      from: "2026-12-07",
      to: "2026-12-13",
    });
  });
  it("une suite faite seulement d'une période", () => {
    expect(seulementPeriode("et la semaine prochaine")).toBe(true);
    expect(seulementPeriode("et le 12 novembre 2026")).toBe(true);
    expect(seulementPeriode("et les avis de la semaine")).toBe(false);
  });
});

describe("comparaison sans « par rapport à »", () => {
  it("la période après « que »", () => {
    expect(separerComparaison(n("on fait plus que l'an dernier"))).toEqual({
      principal: "on fait plus",
      contre: "l an dernier",
    });
    expect(separerComparaison(n("on a fait plus de couverts qu'en novembre")).contre).toBe("en novembre");
    expect(separerComparaison(n("on vend plus que prévu")).contre).toBeNull();
    expect(separerComparaison(n("quel plat se vend le plus le samedi")).contre).toBeNull();
  });
});

it("« par rapport au même mercredi, un an avant »", () => {
  const f = (value: string) => ({ key: "x", label: "x", value, unit: "EUR", warnings: [], sources: [] }) as never;
  expect(evolution(f("110.00"), f("100.00"), "même mercredi, un an avant")).toContain("au même mercredi");
  expect(evolution(f("110.00"), f("100.00"), "même semaine, un an avant")).toContain("à la même semaine");
});
