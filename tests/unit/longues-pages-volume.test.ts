import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DishTargets } from "@/app/(app)/haccp/qualite/dish-targets";
import { MatrixRows, ServedDishes } from "@/app/(app)/menus/allergenes/matrix-rows";
import { RecipeChoice } from "@/app/(app)/menus/correspondances/recipe-choice";
import { RecipeCards, RecipeTable } from "@/app/(app)/menus/recipe-lists";
import { LotTable, type LotView } from "@/app/(app)/stocks/dates-limites/lot-table";
import { ALLERGENS } from "@/lib/recipes/allergens";

vi.mock("@/app/(app)/haccp/qualite/actions", () => ({ setDishTargetAction: vi.fn() }));
vi.mock("@/app/(app)/menus/allergenes/actions", () => ({ setAllergenPageDishesAction: vi.fn() }));
vi.mock("@/app/(app)/stocks/dates-limites/actions", () => ({ closeExpiryLotAction: vi.fn() }));

/**
 * Audit 360°, chantier 10, tour 23 : avec beaucoup de données, ces pages envoyaient jusqu'à 5 Mo. Le premier envoi ne porte
 * plus que le début ; ce qui doit rester exact dès ce moment (totaux, choix enregistré, donnée manquante) est vérifié ici.
 */
const html = <P extends object>(c: (p: P) => React.ReactNode, props: P) =>
  renderToStaticMarkup(createElement(c, props));
const count = (s: string, what: RegExp) => (s.match(what) ?? []).length;
const many = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));

describe("dates limites", () => {
  const lot = (i: number): LotView => ({
    id: `l${i}`,
    itemId: `p${i}`,
    name: `Produit ${i}`,
    kind: "DLC",
    expires: "01/01/2027",
    tone: "danger",
    state: "DLC dépassée",
    received: "2 kg",
    remaining: i === 0 ? null : "1 kg",
    receivedOn: "20/12/2026",
    fromOrder: false,
    lotNumber: null,
    reason: "perte",
    loss: i === 0 ? "/stocks/pertes?e=x" : null,
  });
  const props = {
    establishmentId: "e",
    canManage: true,
    reasons: [
      { code: "ecoule", label: "Écoulé" },
      { code: "perte", label: "Jeté" },
    ],
  };
  it("900 lots : les 30 premiers d'abord, tous s'il y en a peu", () => {
    expect(count(html(LotTable, { ...props, rows: many(900, lot) }), /data-expiry=/g)).toBe(30);
    expect(count(html(LotTable, { ...props, rows: many(12, lot) }), /data-expiry=/g)).toBe(12);
  });
  it("stock inconnu écrit « Donnée manquante », motif proposé et perte à déclarer gardés", () => {
    const s = html(LotTable, { ...props, rows: [lot(0)] });
    expect(s).toContain("Donnée manquante");
    expect(s).toContain('<option value="perte" selected="">');
    expect(s).toContain("Déclarer une perte");
  });
  it("sans droit de gestion : pas de clôture", () => {
    expect(html(LotTable, { ...props, canManage: false, rows: [lot(1)] })).not.toContain("Clore");
  });
});

describe("ventes ↔ fiches", () => {
  const recipes = many(250, (i) => ({ id: `r${i}`, name: `Fiche ${i}` }));
  const props = { id: "x", label: "Plat", className: "", recipes };
  it("la fiche associée reste écrite, les 249 autres attendent d'être utiles", () => {
    const s = html(RecipeChoice, { ...props, current: "r40" });
    expect(count(s, /<option/g)).toBe(2);
    expect(s).toContain('<option value="r40" selected="">Fiche 40</option>');
  });
  it("fiche archivée : rien n'est choisi à sa place", () => {
    const s = html(RecipeChoice, { ...props, recipes: recipes.slice(0, 5), current: "archivee" });
    expect(s).toMatch(/<option value="" disabled="" selected="">/);
    expect(count(s, /<option/g)).toBe(6);
  });
});

describe("fiches techniques", () => {
  type Groups = ComponentProps<typeof RecipeTable>["groups"];
  const group = (id: string, n: number): Groups[number] => ({
    id,
    name: `Catégorie ${id}`,
    icon: "/i.svg",
    rows: many(n, (i) => ({
      id: `${id}${i}`,
      name: `Fiche ${id}${i}`,
      photo: null,
      fallback: "/f.svg",
      missing: i === 0 ? "2 prix manquants" : "",
      cost: i === 0 ? null : "3,20 €",
      price: null,
      foodCost: null,
      coefficient: null,
      margin: null,
      contains: "",
      traces: "",
      ingredients: 3,
    })),
  });
  it("le nombre d'une catégorie reste entier même quand ses fiches arrivent en deux fois", () => {
    const groups = [group("a", 20), group("b", 100), group("c", 9)];
    const cards = html(RecipeCards, { groups });
    expect(count(cards, /data-recipe-card=/g)).toBe(24);
    expect(cards).toMatch(/Catégorie b<span[^>]*>100<\/span>/);
    expect(cards).not.toContain("Catégorie c");
    expect(count(html(RecipeTable, { groups }), /href="\/menus\//g)).toBe(24);
  });
  it("coût inconnu écrit « Donnée manquante » dans les deux présentations", () => {
    const groups = [group("a", 1)];
    for (const s of [html(RecipeCards, { groups }), html(RecipeTable, { groups })]) {
      expect(s).toContain("Donnée manquante");
      expect(s).toContain("2 prix manquants");
    }
  });
});

describe("allergènes et qualité", () => {
  const cells = `ct${"-".repeat(ALLERGENS.length - 2)}`;
  const dish = (i: number) => ({
    id: `d${i}`,
    name: `Plat ${i}`,
    course: "Plat",
    cells,
    undeclared: "",
    hidden: i === 1,
  });
  it("chaque case dit contient, traces ou non", () => {
    const s = html(MatrixRows, { dishes: [{ ...dish(0), undeclared: "Sauce" }, dish(1)] });
    expect(s).toContain(`aria-label="${ALLERGENS[0].label} : contient"`);
    expect(s).toContain(`aria-label="${ALLERGENS[1].label} : traces"`);
    expect(s).toContain(`aria-label="${ALLERGENS[2].label} : non"`);
    expect(s).toContain("Allergènes non vérifiés : Sauce");
    expect(count(s, /data-not-served/g)).toBe(1);
    expect(count(html(MatrixRows, { dishes: many(250, dish) }), /<tr/g)).toBe(40);
  });
  it("plats servis : le compte est là, la liste se prépare à l'ouverture", () => {
    const s = html(ServedDishes, { dishes: many(250, dish), establishmentId: "e", establishmentName: "Essai" });
    expect(s).toContain("Plats servis à Essai (249 sur 250)");
    expect(s).not.toContain("<input");
  });
  it("cibles par plat : tous les plats et leur poids, sans formulaire fermé", () => {
    const s = html(DishTargets, {
      dishes: many(250, (i) => ({
        ...dish(i),
        portionWeightG: i ? null : 320,
        tolerancePct: null,
        platingStandard: null,
      })),
    });
    expect(count(s, /<summary/g)).toBe(250);
    expect(s).toContain("320 g ± 5 %");
    expect(s).not.toContain("<form");
  });
});
