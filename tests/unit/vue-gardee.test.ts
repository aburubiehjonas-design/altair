import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { backWithView, switchBack } from "@/lib/web/switch-back";
import { avecVue, vueGardee } from "@/lib/web/vue-gardee";
import { lirePage } from "../lire-page";

const ID = "1bdc9e2c-9a2a-405e-aa8a-10178280f295";
const q = (s: string) => new URLSearchParams(s);

/** Changer de restaurant garde la période, l'onglet et le filtre (audit 360°, chantier 11, lot 21). */
describe("changer de restaurant sans perdre ce qu'on regardait", () => {
  it("garde la période, l'onglet et le filtre", () => {
    expect(vueGardee("/rh/absences", q("e=x&mois=2026-11&vue=mois&filtre=tous"))).toEqual([
      ["mois", "2026-11"],
      ["vue", "mois"],
      ["filtre", "tous"],
    ]);
  });
  it("oublie les fiches, les panneaux ouverts et les valeurs étranges", () => {
    expect(vueGardee("/planning", q(`salarie=${ID}&edit=1&piece=kbis&f=${ID}&t=${"x".repeat(60)}&v=<b>`))).toEqual([]);
  });
  it("« p » : une période dans les contrôles, un numéro de page ailleurs", () => {
    expect(vueGardee("/administratif/controles/caisse", q("p=6"))).toEqual([["p", "6"]]);
    expect(vueGardee("/referencement", q("p=2"))).toEqual([]);
  });
  it("complète le lien d'un autre restaurant, seulement vers la même page", () => {
    expect(avecVue("/rh/conges?e=b", "/rh/conges", q("e=a&mois=2026-09"))).toBe("/rh/conges?e=b&mois=2026-09");
    expect(avecVue("/rh/conges?e=b", "/rh", q("mois=2026-09"))).toBe("/rh/conges?e=b");
    expect(avecVue("/rh/conges?e=b&mois=2026-01", "/rh/conges", q("mois=2026-09"))).toBe("/rh/conges?e=b&mois=2026-01");
  });
  it("sélecteur de l'en-tête : même page seulement, jamais une autre adresse", () => {
    expect(backWithView("/banque", `/banque?e=${ID}&h=30`)).toBe("/banque?h=30");
    expect(backWithView("/equipe", `/equipe/${ID}?vue=mois`)).toBe("/equipe");
    expect(backWithView("/banque", "https://exemple.fr/banque?h=30")).toBe("/banque");
    expect(backWithView("/banque", null)).toBe("/banque");
  });
  it("sélecteur de l'en-tête : on reste sur la sous-page où l'on est", () => {
    expect(switchBack("/administratif/controles/caisse")).toBe("/administratif/controles/caisse");
    expect(switchBack(`/maintenance/pannes/${ID}`)).toBe("/administratif/pannes");
  });
  it("les pastilles de restaurant passent par RestaurantLink", () => {
    for (const f of ["app/(app)/rh/rh-shell.tsx", "components/ui/choix-restaurant.tsx"])
      expect(readFileSync(`src/${f}`, "utf8")).toContain("<RestaurantLink");
    for (const f of ["clients/fidelite", "referencement", "reputation/fiche"])
      expect(readFileSync(`src/app/(app)/${f}/page.tsx`, "utf8")).toContain("<ChoixRestaurant");
  });
  it("chercher ou changer de période ne retire pas l'autre filtre", () => {
    const lit = (f: string) => lirePage(`src/app/(app)/${f}`);
    expect(lit("fournisseurs/page.tsx")).toContain('name="archives" value="1"');
    expect(lit("stocks/pertes/page.tsx")).toContain("hidden={motif ? { motif }");
    expect(lit("achats/receptions/page.tsx")).toContain('name="etat" value={etat}');
  });
});
