import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));
vi.mock("@/app/(app)/planning/strip-actions", () => ({}));

import {
  ConseilMinimum,
  ConseilPlusRapide,
  ProduitsConseilles,
} from "@/app/(app)/achats/catalogue/panier-fournisseur-conseils";
import { BudgetInput } from "@/components/planning/stats-dock-saisies";
import { D } from "@/lib/finance";

const texte = (html: string) => html.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ");
const g = { s: { id: "s1", name: "Primeur" }, lines: [], fst: null } as unknown as Parameters<
  typeof ConseilPlusRapide
>[0]["g"];
const sup = new Map([["s2", { name: "Marée" }]]) as unknown as Parameters<typeof ConseilPlusRapide>[0]["sup"];
const deplacer = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ itemId: `p${i}`, name: `Produit ${i}`, to: "s2", extraHt: new D(0) }));

const conseils = {
  minimum: (n: number) => (
    <ConseilMinimum
      g={g}
      cart={[]}
      byId={new Map()}
      sup={sup}
      advice={[{ supplierId: "s1", missing: new D(1), moves: deplacer(n) }]}
      setLine={() => {}}
    />
  ),
  rapide: (n: number) => (
    <ConseilPlusRapide
      g={g}
      sup={sup}
      faster={deplacer(n).map((m) => ({ ...m, from: "s1", delivery: "2026-12-28", reason: "franco" as const }))}
      moveFaster={() => {}}
    />
  ),
  recommandation: (n: number) => (
    <ProduitsConseilles
      g={g}
      items={
        Array.from({ length: n }, (_, i) => ({
          itemId: `p${i}`,
          name: `Produit ${i}`,
          unit: "kg",
          suggested: "2",
          cheapest: "s1",
          offers: [],
        })) as unknown as Parameters<typeof ProduitsConseilles>[0]["items"]
      }
      cart={[]}
      setLine={() => {}}
    />
  ),
};

describe("conseils du panier : une liste coupée le dit (C12-150)", () => {
  it.each([
    ["minimum", 4],
    ["rapide", 6],
    ["recommandation", 5],
  ] as const)("%s : %i produits montrés, les suivants annoncés", (nom, max) => {
    const lire = (n: number) => texte(renderToStaticMarkup(conseils[nom](n)));
    expect(lire(max)).not.toContain("autre");
    expect(lire(max + 1)).toContain("et 1 autre produit ");
    expect(lire(max + 3)).toContain("et 3 autres produits");
    expect(lire(max + 3)).not.toContain(`Produit ${max}`);
  });
});

it("ventes du jour du planning : la date est lue en toutes lettres (C12-151)", () => {
  const lire = (date: string) =>
    texte(
      renderToStaticMarkup(
        <BudgetInput
          {...({ establishmentId: "e1", monday: date, dayInputs: {} } as unknown as Parameters<typeof BudgetInput>[0])}
          date={date}
          cell={{ budget: null } as unknown as Parameters<typeof BudgetInput>[0]["cell"]}
        />,
      ),
    );
  expect(lire("2026-12-21")).toContain("Ventes budgétées du lundi 21 décembre");
  expect(lire("2027-01-01")).toContain("Ventes budgétées du vendredi 1er janvier");
});
