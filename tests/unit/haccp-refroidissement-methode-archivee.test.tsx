import { expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

/** Méthode archivée pendant un refroidissement (C12-179) : le suivi en cours garde ses étapes et son rappel. */
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/session", () => ({ requirePage: async () => ({ ctx: {} }) }));
vi.mock("@/lib/auth/permissions", async (load) => ({
  ...(await load<typeof import("@/lib/auth/permissions")>()),
  hasPermission: () => true,
}));
vi.mock("@/app/(app)/scope-data", () => ({
  loadScope: async () => ({ establishments: [{ id: "e1", name: "Exemple" }], selection: "e1" }),
}));
vi.mock("@/lib/services/haccp/haccp-trace-temperatures", () => ({ productTempChoices: async () => [] }));
vi.mock("@/app/(app)/haccp/actions", () => ({ cancelProductTempAction: null }));
vi.mock("@/app/(app)/haccp/cancel-form", () => ({ CancelForm: () => null }));
vi.mock("@/app/(app)/haccp/refroidissement/actions", () => ({ cancelCoolingPointAction: null }));
vi.mock("@/components/ui/establishment-picker", () => ({ EstablishmentPicker: () => null }));
vi.mock("@/app/(app)/haccp/refroidissement/cooling-forms", () => ({
  MeasureForm: (p: { steps: string[]; checkEveryMinutes: number | null }) => (
    <i data-mesure="">
      {p.steps.join(", ")} / {p.checkEveryMinutes}
    </i>
  ),
  StartCoolingForm: (p: { methods: { name: string }[] }) => (
    <i data-choix="">{p.methods.map((m) => m.name).join(", ")}</i>
  ),
}));
vi.mock("@/lib/services/haccp/haccp-cooling", () => {
  const start = new Date();
  const method = (id: string, name: string, archivedAt: Date | null) => ({
    equipmentName: null,
    method: {
      id,
      name,
      method: "cellule",
      maxQuantityKg: null,
      container: null,
      targetTemp: "10",
      maxMinutes: 120,
      checkEveryMinutes: 20,
      steps: "Portionner\nCouvrir",
      archivedAt,
    },
  });
  const all = [method("m1", "Cellule du bas", null), method("m2", "Bain glacé", start)];
  return {
    listCoolingMethods: async (_: unknown, __: string, o: { includeArchived?: boolean } = {}) =>
      all.filter((m) => o.includeArchived || !m.method.archivedAt),
    listCoolings: async (_: unknown, __: string[], ___: unknown, o: { inProgressOnly?: boolean } = {}) =>
      o.inProgressOnly
        ? [
            {
              by: "Ana",
              endBy: null,
              points: [],
              curve: [{ at: start, temp: "70", kind: "debut", by: "Ana", note: null }],
              row: {
                id: "r1",
                productLabel: "Sauce",
                status: "en_cours",
                startAt: start,
                startTemp: "70",
                targetTemp: "10",
                maxMinutes: 120,
                coolingMethodId: "m2",
                coolingMethod: "bain_glace",
              },
            },
          ]
        : [],
  };
});

it("garde les étapes et le rappel de la méthode archivée, sans la proposer pour un nouveau suivi", async () => {
  const { default: Page } = await import("@/app/(app)/haccp/refroidissement/page");
  const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) })).replaceAll("<!-- -->", "");
  expect(html).toContain('<i data-mesure="">Portionner, Couvrir / 20</i>');
  expect(html).toContain('<i data-choix="">Cellule du bas</i>');
});
