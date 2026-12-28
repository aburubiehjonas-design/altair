import { ruleTitle } from "@/lib/help/regle-connue";
import { describe, expect, it } from "vitest";
import { quickRows, type Found } from "@/components/shell/quick-search-lignes";

const pages = [
  { href: "/achats/accueil", label: "Tableau de bord", group: "Achats" },
  { href: "/finance/charges-fixes", label: "Charges fixes", group: "Finance" },
];
const reply = (over: Partial<Found>): Found => ({
  q: "eau",
  failed: false,
  groups: [
    {
      key: "pages",
      label: "Pages",
      items: [{ id: "f", title: "Charges fixes", detail: "Finance", href: "/finance/charges-fixes" }],
    },
  ],
  ...over,
});
const labels = (found: Found, q = "eau") => quickRows(q, found, pages, null).map((r) => r.label);

describe("C08-279 : recherche rapide, un morceau au milieu d'un mot ne passe pas devant la vraie réponse", () => {
  it("« eau » ne propose plus « Tableau de bord » quand la recherche a répondu", () => {
    expect(labels(reply({}))).toEqual(["Charges fixes", "Tous les résultats pour « eau »"]);
  });

  it("sans réponse, ou en panne, le menu sert encore de secours", () => {
    expect(labels(reply({ q: "" }))[0]).toBe("Tableau de bord");
    expect(labels(reply({ failed: true, groups: [] }))[0]).toBe("Tableau de bord");
    expect(labels(reply({ groups: [] }))[0]).toBe("Tableau de bord");
  });

  it("le début d'un mot reste proposé d'abord", () => {
    expect(labels(reply({ q: "tabl" }), "tabl")[0]).toBe("Tableau de bord");
  });
});

describe("tour 151 : la règle connue de l'aide est proposée en premier", () => {
  it("« je peux recongeler » mène à la réponse, dans l'aide", () => {
    const rows = quickRows(
      "je peux recongeler",
      reply({ q: "je peux recongeler", rule: "Recongeler un produit" }),
      pages,
      null,
    );
    expect(rows[0]).toMatchObject({
      label: "Lire la réponse : Recongeler un produit",
      href: "/aide?q=je%20peux%20recongeler",
    });
  });
  it.each([
    ["je peux recongeler", "Recongeler un produit"],
    ["combien de temps garder les factures", "Garder les factures"],
    ["un salarié peut travailler le dimanche", "Travailler le dimanche"],
  ])("« %s » → %s", (q, titre) => expect(ruleTitle(q)).toBe(titre));
  it.each([
    "saumon",
    "factures",
    "metro",
    "karim",
    "planning",
    "frigo 2",
    "extincteur",
    "mutuelle",
    "congés",
    "dupont",
    "facture metro",
    "bavette",
    "contrat karim",
    "lot 1234",
    "huile",
    "extra",
    "gants",
    "acompte",
    "dimanche",
    "stagiaire",
    "corriger un inventaire validé",
  ])("« %s » : on cherche une fiche, pas une règle", (q) => expect(ruleTitle(q)).toBeNull());
});
