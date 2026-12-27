/** C12-234 à C12-236 : l'inventaire et le ratio matière n'affichent ni faux total ni fausse explication. */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const etat = vi.hoisted(() => ({ inventaire: {} as unknown, inventaires: [] as unknown[], calculs: [] as string[] }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/session", () => ({ requirePage: async () => ({ ctx: {} }) }));
vi.mock("@/lib/auth/permissions", async (original) => ({
  ...(await original<object>()),
  hasPermission: () => false,
}));
vi.mock("@/app/(app)/scope-data", () => ({
  loadScope: async () => ({ establishments: [{ id: "e1", name: "Bistrot" }], selection: "e1" }),
}));
vi.mock("@/app/(app)/stocks/commun", () => ({ restaurantDuStock: async () => "e1" }));
vi.mock("@/lib/services/purchasing/stock", async (original) => ({
  ...(await original<object>()),
  getInventory: async () => etat.inventaire,
}));
vi.mock("@/lib/services/purchasing/theoretical-stock", () => ({
  validatedInventories: async () => etat.inventaires,
}));
const somme = { value: null, n: 0, unvalued: 0 };
vi.mock("@/lib/services/purchasing/food-cost", () => ({
  foodCostReport: async (_: unknown, debut: string, fin: string) => {
    etat.calculs.push(`${debut} ${fin}`);
    return {
      canSeeSales: true,
      sales: { amountHt: null },
      gap: {
        opening: { countDate: "2026-11-01" },
        closing: { countDate: "2026-12-01" },
        periodDays: 30,
        method: "dernier_prix",
        figures: { theoretical: { value: null } },
      },
      figures: {
        revenue: null,
        groups: [{ group: "liquide", ...Object.fromEntries(COLONNES.map((c) => [c, somme])) }],
      },
      topGaps: [],
      stock: { opening: { value: null, zones: [] }, closing: { value: null, zones: [] } },
    };
  },
}));
const COLONNES = ["opening", "purchased", "closing", "actual", "lost", "theoretical", "unexplained"];
vi.mock("@/components/finance/figure", () => ({ FigureCard: () => null }));
vi.mock("@/components/purchasing/module-header", () => ({ ModuleHeader: () => null }));
vi.mock("@/components/purchasing/kept-sends", () => ({ KeptSendLeft: () => null }));
vi.mock("@/components/help/mots-du-tableau", () => ({ MotsDuTableau: () => null }));
vi.mock("@/components/ui/establishment-picker", () => ({ EstablishmentPicker: () => null }));
vi.mock("@/components/ui/lien-ici", () => ({
  RestaurantFiche: () => null,
  LienIci: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock("@/app/(app)/stocks/inventaires/[id]/count-form", () => ({ CountForm: () => null }));
vi.mock("@/app/(app)/stocks/actions", () => ({ deleteDraftAction: async () => ({}) }));

import InventoryPage from "@/app/(app)/stocks/inventaires/[id]/page";
import FoodCostPage from "@/app/(app)/stocks/ratio-matiere/page";

const texte = (html: string) => html.replace(/&#x27;/g, "'").replace(/[\u00a0\u202f]/g, " ");
const inventaire = async (status: "draft" | "validated", valeurs: (string | null)[]) => {
  etat.inventaire = {
    establishmentName: "Bistrot",
    inv: {
      id: "i1",
      establishmentId: "e1",
      countDate: "2026-12-01",
      label: null,
      status,
      validatedAt: null,
      totalValue: null,
    },
    lines: valeurs.map((value, i) => ({
      name: `Produit ${i}`,
      unit: "kg",
      category: "food",
      zone: "Cave",
      line: { id: `l${i}`, itemId: `p${i}`, quantity: "2", unitCost: null, value },
    })),
  };
  return texte(
    renderToStaticMarkup(
      await InventoryPage({ params: Promise.resolve({ id: "i1" }), searchParams: Promise.resolve({}) }),
    ),
  );
};
const ratio = async (sp: Record<string, string> = {}) =>
  texte(renderToStaticMarkup(await FoodCostPage({ searchParams: Promise.resolve(sp) })));

beforeEach(() => {
  etat.calculs = [];
  etat.inventaires = [
    { id: "dec", countDate: "2026-12-01", label: null },
    { id: "nov", countDate: "2026-11-01", label: null },
    { id: "oct", countDate: "2026-10-01", label: null },
  ];
});

it("un brouillon lu par une personne qui ne compte pas n'affiche pas « 0,00 € »", async () => {
  const html = await inventaire("draft", [null, null]);
  expect(html).not.toContain("0,00");
  expect(html).toContain("2 produits comptés. La valeur se calcule à la validation.");
  expect(html).toContain("Produit 1");
  expect(html).not.toContain("/stocks/ratio-matiere");
});

it("un inventaire validé sans aucun prix dit « Donnée manquante », avec un prix il donne le total", async () => {
  const vide = await inventaire("validated", [null]);
  expect(vide).not.toContain("0,00");
  expect(vide).toContain("Donnée manquante");
  const connu = await inventaire("validated", ["12.50", null]);
  expect(connu).toContain("12,50 € HT");
  expect(connu).toContain("1 sans prix");
  expect(connu).toContain("/stocks/ratio-matiere?e=e1&amp;fin=i1");
});

it("ratio : le plus ancien inventaire choisi comme fin ne fait pas dire qu'il en manque un", async () => {
  const html = await ratio({ fin: "oct" });
  expect(html).toContain("Aucun inventaire validé avant le 01/10/2026");
  expect(html).not.toContain("Il faut deux inventaires validés");
  expect(etat.calculs).toEqual([]);
});

it("ratio : un début qui ne précède pas la fin est remplacé, et la page le dit", async () => {
  const html = await ratio({ debut: "dec", fin: "nov" });
  expect(etat.calculs).toEqual(["oct nov"]);
  expect(html).toContain("L'inventaire du 01/12/2026 n'est pas avant celui du 01/11/2026");
  expect(await ratio({ debut: "oct", fin: "dec" })).not.toContain("n'est pas avant");
});

it("ratio : un seul inventaire validé, la page demande d'en faire un second", async () => {
  etat.inventaires = etat.inventaires.slice(0, 1);
  expect(await ratio()).toContain("Il faut deux inventaires validés");
});

it("ratio : sans vente sur la période, la page n'affirme pas que la caisse n'est pas branchée", async () => {
  const html = await ratio();
  expect(html).toContain("Aucune vente reçue sur cette période");
  expect(html).not.toContain("branchée");
});
