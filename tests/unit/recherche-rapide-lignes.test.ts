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
