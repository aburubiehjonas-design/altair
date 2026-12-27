/** Contrôle qualité des plats : l'historique reste lisible sans fiche active (C12-224), une assiette refusée dit pourquoi (C12-225). */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const etat = vi.hoisted(() => ({ plats: [] as unknown[], controles: [] as unknown[], droits: new Set<string>() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth/session", () => ({
  requirePage: async () => ({ ctx: {}, tablet: false, org: { modulePacks: ["haccp", "achats"] } }),
}));
vi.mock("@/lib/auth/permissions", async (original) => ({
  ...(await original<typeof import("@/lib/auth/permissions")>()),
  hasPermission: (_ctx: unknown, permission: string) => etat.droits.has(permission),
}));
vi.mock("@/app/(app)/scope-data", () => ({
  loadScope: async () => ({ establishments: [{ id: "e1", name: "Restaurant fictif" }], selection: "e1" }),
}));
vi.mock("@/lib/services/compliance/dish-quality", async (original) => ({
  dishStats: (await original<typeof import("@/lib/services/compliance/dish-quality")>()).dishStats,
  dishTargets: async () => etat.plats,
  listDishChecks: async () => etat.controles,
}));
vi.mock("@/app/(app)/haccp/qualite/actions", () => ({ recordDishCheckAction: vi.fn(), setDishTargetAction: vi.fn() }));
vi.mock("@/app/(app)/haccp/qualite/dish-targets", () => ({ DishTargets: () => null }));
vi.mock("@/components/ui/action-form", () => ({ ActionForm: () => null }));
vi.mock("@/components/ui/establishment-picker", () => ({ EstablishmentPicker: () => null }));
vi.mock("@/components/ui/phone-more", () => ({ PhoneMore: ({ children }: { children: React.ReactNode }) => children }));

import QualitePage from "@/app/(app)/haccp/qualite/page";

const controle = {
  id: "c1",
  recipeId: "p1",
  recipeName: "Magret fictif",
  checkedAt: new Date(),
  by: "Zoé",
  weightG: 300,
  targetWeightG: 300,
  tolerancePct: null,
  platingOk: true,
  temperatureOk: false,
  conform: false,
  comment: null,
  hasPhoto: false,
};
const page = async () => renderToStaticMarkup(await QualitePage({ searchParams: Promise.resolve({}) }));

beforeEach(() => {
  etat.plats = [{ id: "p1", name: "Magret fictif", portionWeightG: 300 }];
  etat.controles = [controle];
  etat.droits = new Set(["haccp.record", "recipes.manage"]);
});

it("toutes les fiches archivées : les contrôles déjà faits restent affichés, sans formulaire", async () => {
  etat.plats = [];
  const html = await page();
  expect(html).toContain('data-testid="dish-checks"');
  expect(html).toContain("Magret fictif");
  expect(html).not.toContain('id="controler"');
  etat.controles = [];
  expect(await page()).toContain("Aucune fiche technique");
});

it("assiette refusée pour sa température seule : le tableau par plat le dit", async () => {
  expect(await page()).toMatch(/data-label="Température à revoir"[^>]*>1</);
  etat.controles = [{ ...controle, temperatureOk: null, conform: true }];
  expect(await page()).toMatch(/data-label="Température à revoir"[^>]*>0</);
});

it("lecture seule : pas de colonne vide à gauche des tableaux", async () => {
  expect(await page()).toContain("xl:grid-cols-");
  etat.droits = new Set();
  expect(await page()).not.toContain("xl:grid-cols-");
});
