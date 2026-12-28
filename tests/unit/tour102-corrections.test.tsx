import { expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { D, Money } from "@/lib/finance";
import CleaningPlanPage from "@/app/(app)/haccp/nettoyage/plan/page";
import { TableauDesEcarts } from "@/app/(app)/stocks/ecarts/tableau-des-ecarts";

const faux = vi.hoisted(() => ({ ligne: {} as Record<string, unknown> }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/web/telephone", () => ({ estTelephone: async () => false }));
vi.mock("@/components/ui/phone-cards.css", () => ({}));
vi.mock("@/lib/auth/session", () => ({ requirePage: async () => ({ ctx: {} }) }));
vi.mock("@/app/(app)/scope-data", () => ({
  loadScope: async () => ({ establishments: [{ id: "e", name: "Un" }], establishmentIds: ["e"], selection: "e" }),
}));
vi.mock("@/components/help/mots-du-tableau", () => ({ MotsDuTableau: () => null }));
vi.mock("@/components/ui/pager", () => ({ Pager: () => null }));
vi.mock("@/components/ui/ensuite", () => ({ Ensuite: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/components/ui/action-form", () => ({
  ActionForm: ({ submit, children }: { submit: string; children?: React.ReactNode }) => (
    <form data-submit={submit}>{children}</form>
  ),
}));
vi.mock("@/components/ui/establishment-picker", () => ({ EstablishmentPicker: () => null }));
vi.mock("@/components/ui/opened-since", () => ({ OpenedSince: () => null }));
vi.mock("@/components/ui/form-pending", () => ({ FormPending: () => null }));
vi.mock("@/app/(app)/haccp/actions", () => ({
  archiveCleaningAction: "a",
  cleaningPresetAction: "a",
  deleteCleaningAction: "a",
  editCleaningAction: "a",
  moveCleaningAction: "a",
  saveCleaningTaskAction: "a",
  saveZoneAction: "a",
}));
vi.mock("@/lib/services/haccp/haccp-nettoyage-plan", () => ({
  cleaningPlan: async () => {
    const poste = (id: string, zoneId: string) => ({
      id,
      zoneId,
      name: `Poste ${id}`,
      archivedAt: null,
      frequency: "jour",
      method: null,
      dueBy: null,
    });
    return [
      { zone: { id: "retiree", name: "Cave", archivedAt: new Date(0) }, tasks: [poste("ancien", "retiree")] },
      { zone: { id: "cuisine", name: "Cuisine", archivedAt: null }, tasks: [poste("actuel", "cuisine")] },
    ];
  },
}));

it("un poste d'une zone retirée ne s'ouvre pas en modification : l'enregistrer le changeait de zone (C12-170)", async () => {
  const page = async (poste: string) =>
    renderToStaticMarkup(await CleaningPlanPage({ searchParams: Promise.resolve({ poste, archives: "1" }) }));
  expect(await page("actuel")).toContain("Modifier « Poste actuel »");
  expect(await page("ancien")).not.toContain("Modifier « Poste ancien »");
});

it("compté en fûts puis suivi en litres : aucun nombre de fûts n'est écrit en litres (C12-171)", () => {
  const n = (v: string) => new D(v);
  faux.ligne = {
    item: { id: "p", name: "Fût", unit: "L", category: "beverage" },
    opening: n("5"),
    purchased: n("7"),
    closing: n("2"),
    lost: n("1"),
    transfers: n("3"),
    actual: n("10"),
    theoretical: n("0"),
    unexplained: n("9"),
    covered: false,
    unitCost: n("51"),
    values: { actual: Money.of("510"), lost: null, theoretical: null, unexplained: Money.of("459") },
    rotation: null,
    daysOfStock: null,
    warnings: [],
    uncountedAtClose: false,
    unitChanged: false,
    countedAtOpen: true,
    countedAtClose: true,
  };
  const html = (openingOldUnit: boolean, closingOldUnit: boolean) => {
    const gap = {
      opening: { id: "a" },
      closing: { id: "b" },
      rows: [{ ...faux.ligne, openingOldUnit, closingOldUnit }],
    } as unknown as Parameters<typeof TableauDesEcarts>[0]["gap"];
    return renderToStaticMarkup(<TableauDesEcarts gap={gap} est="e" showAll={false} askedPage={1} />);
  };
  expect(html(false, false)).toMatch(/5\s*L</);
  expect(html(true, true)).not.toMatch(/\d\s*L</);
  // Inventaire final compté après le passage : lui est bien en litres.
  expect(html(true, false).match(/\d\s*L</g)).toHaveLength(1);
});
