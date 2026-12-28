import { describe, expect, it } from "vitest";
import { bestMatches, matchRank, searchPages } from "@/lib/search/pages";
import { categoriesFor } from "@/lib/shell/categories";
import { navigationFor } from "@/lib/shell/navigation";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";

const ctx: AccessContext = {
  userId: "u",
  organizationId: "o",
  role: "owner",
  establishmentIds: null,
};
const menu = categoriesFor([], navigationFor(ctx, { hasEmployee: false }).modules);
const liens = (q: string) => searchPages(menu, q, () => true, 30)?.items.map((i) => i.href) ?? [];

describe("la bonne page ne disparaît pas pendant la frappe (C08-295)", () => {
  it.each([
    ["bon de commande", "bon de comm", "/achats/commandes"],
    ["contrôle des factures", "contrôle des f", "/achats/controle"],
    ["comparer les restaurants", "comparer les res", "/achats/etablissements"],
  ])("« %s », dès « %s »", (entier, debut, href) => {
    for (let n = debut.length; n <= entier.length; n++)
      expect(liens(entier.slice(0, n)), entier.slice(0, n)).toContain(href);
  });

  it("une page du menu qui répond déjà garde sa place", () => {
    expect(liens("commandes")[0]).toBe("/achats/commandes");
    // Le mot courant d'une page déjà bien placée ne la fait pas passer devant les autres.
    expect(matchRank("Commandes", [], "commande")).toBe(-1);
    expect(
      bestMatches(
        [
          { item: "a", rank: 4 },
          { item: "b", rank: 1 },
        ],
        5,
      ).items,
    ).toEqual(["b"]);
  });
});

describe("le titre lu en haut d'une page rouvre cette page (C08-296)", () => {
  it.each([
    ["Modèle de liste de contrôle", "/haccp/checklists/modeles"],
    ["Transferts de stock", "/stocks/transferts"],
    ["Nouvelle facture d'achat", "/achats/factures/nouvelle"],
    ["Catégories des fiches techniques", "/menus/categories"],
    ["Opérations des relevés", "/banque/operations"],
    ["Anciens avis : aperçu", "/reputation/anciens-avis"],
  ])("« %s »", (titre, href) => {
    expect(liens(titre).slice(0, 3)).toContain(href);
  });
});

describe("les pages ouvertes à tous se trouvent aussi sans leur menu (C08-297)", () => {
  const lien = (role: AccessContext["role"], q: string) => {
    const c: AccessContext = { ...ctx, role };
    const m = categoriesFor([], navigationFor(c, { hasEmployee: false }).modules);
    return (
      searchPages(m, q, (p) => hasPermission(c, p as Parameters<typeof hasPermission>[1]), 30)?.items.map(
        (i) => i.href,
      ) ?? []
    );
  };
  it.each([
    ["signaler une panne", "/maintenance/panne"],
    ["frigo en panne", "/maintenance/panne"],
    ["aide", "/aide"],
    ["contacter altair", "/aide"],
    ["notifications", "/notifications"],
    ["les mots expliqués", "/aide/lexique"],
  ])("chef de cuisine : « %s »", (q, href) => {
    expect(lien("chef", q)).toContain(href);
  });

  it("sans donner la panne à qui n'a pas le droit de la signaler", () => {
    expect(lien("controller", "signaler une panne")).not.toContain("/maintenance/panne");
  });
});

describe("l'accueil et les pages hors du menu (C08-298, C08-299)", () => {
  const premier = (role: AccessContext["role"], q: string) => {
    const c: AccessContext = { ...ctx, role };
    const m = categoriesFor([], navigationFor(c, { hasEmployee: false }).modules);
    return searchPages(m, q, (p) => hasPermission(c, p as Parameters<typeof hasPermission>[1]), 30)?.items[0]?.href;
  };
  it.each([
    ["owner", "à faire", "/"],
    ["chef", "à faire", "/"],
    ["director", "mentions employeur", "/equipe/employeur"],
    ["rh", "à faire", "/rh"],
    ["rh", "mentions employeur", "/equipe/employeur"],
    ["chef", "pannes et entretien", "/administratif/pannes"],
    ["viewer", "duerp", "/rh/duerp"],
    ["viewer", "produits et prix", "/achats/catalogue"],
  ] as const)("%s : « %s »", (role, q, href) => {
    expect(premier(role, q)).toBe(href);
  });

  it("la direction garde ses mentions dans la fiche du restaurant, et « clients à faire revenir » ses clients", () => {
    expect(liens("mentions employeur")).not.toContain("/equipe/employeur");
    expect(liens("clients à faire revenir")).not.toContain("/");
  });
});
