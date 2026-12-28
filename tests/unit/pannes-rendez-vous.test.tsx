/** C12-237, C12-238 : un rendez-vous pris n'est plus « Non prévu », et un passage dépassé se dit « à noter ». */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const etat = vi.hoisted(() => ({
  entretiens: new Map<string, string>(),
  pannes: new Map<string, string>(),
  nouvelles: new Map<string, unknown[]>(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/session", () => ({ requirePage: async () => ({ ctx: { organizationId: "o1" } }) }));
vi.mock("@/lib/auth/permissions", async (original) => ({
  ...(await original<object>()),
  hasPermission: () => false,
}));
vi.mock("@/app/(app)/scope-data", () => ({
  loadScope: async () => ({ establishments: [{ id: "e1", name: "Bistrot" }], selection: "e1" }),
}));
vi.mock("@/lib/web/scope", async (original) => ({ ...(await original<object>()), todayParis: () => "2026-12-27" }));
const equipement = (id: string, nextDue: string | null) => ({
  equipment: { id, name: `Appareil ${id}`, kind: "hotte", location: null, serviceEveryMonths: null },
  nextDue,
  due: nextDue ? "ok" : null,
  lastServiceOn: null,
  cost12Ht: null,
});
vi.mock("@/lib/services/compliance/maintenance", () => ({
  equipmentRegister: async () => [equipement("a", "2027-06-01"), equipement("b", null), equipement("c", null)],
  retiredEquipment: async () => [],
}));
vi.mock("@/lib/services/compliance/maintenance-lecture", () => ({
  issuesTakenBy: async () => new Map(),
  listInterventions: async () => [],
  listIssues: async () => [
    {
      id: "p1",
      equipmentId: "b",
      equipmentName: "Four",
      title: "Ne chauffe plus",
      status: "ouvert",
      severity: "bloquant",
      retired: false,
      reportedAt: new Date("2026-12-20T09:00:00Z"),
    },
  ],
}));
vi.mock("@/lib/services/compliance/maintenance-repairs", () => ({
  pendingQuotes: async () => [],
  seesRepairCosts: () => false,
}));
vi.mock("@/lib/services/compliance/maintenance-suivi", () => ({ issueNotes: async () => etat.nouvelles }));
vi.mock("@/lib/services/compliance/maintenance-passages", () => ({
  plannedVisits: async (_: string, of: string) => (of === "equipment" ? etat.entretiens : etat.pannes),
}));
vi.mock("@/components/ui/ailleurs", () => ({ Ailleurs: () => null }));
vi.mock("@/app/(app)/administratif/admin-shell", () => ({
  AdminShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  linkButton: () => "",
}));
vi.mock("@/app/(app)/maintenance/forms", () => ({ InterventionForm: () => null }));
vi.mock("@/app/(app)/administratif/pannes/actions", () => ({
  addCommonEquipmentAction: async () => ({}),
  addEquipmentAction: async () => ({}),
}));

import IssuesPage from "@/app/(app)/administratif/pannes/page";

const page = async () => renderToStaticMarkup(await IssuesPage({ searchParams: Promise.resolve({}) }));
const ligne = (html: string, id: string) =>
  html.slice(html.indexOf(`data-equipment="Appareil ${id}"`)).split("</li>")[0]!;
const ordre = (html: string) => [...html.matchAll(/data-equipment="Appareil (\w)"/g)].map((m) => m[1]);

beforeEach(() => {
  etat.entretiens = new Map();
  etat.pannes = new Map();
  etat.nouvelles = new Map();
});

it("un entretien avec rendez-vous n'est pas « Non prévu », et passe devant une échéance plus lointaine", async () => {
  etat.entretiens.set("c", "2026-12-28");
  const html = await page();
  expect(ligne(html, "c")).toContain("passage prévu lundi 28/12/2026");
  expect(ligne(html, "c")).not.toContain("Non prévu");
  expect(ligne(html, "c")).not.toContain("à noter");
  expect(ligne(html, "b")).toContain("Non prévu");
  expect(ordre(html)).toEqual(["c", "a", "b"]);
});

it("un entretien dont le jour est passé sans rien de noté le demande", async () => {
  etat.entretiens.set("c", "2026-12-21");
  expect(ligne(await page(), "c")).toContain("passage prévu lundi 21/12/2026, à noter");
});

it("une panne dont le passage est dépassé le dit, que la dernière nouvelle en parle ou non", async () => {
  etat.pannes.set("p1", "2026-12-21");
  expect(await page()).toContain("Passage prévu lundi 21/12/2026 · passage à noter");
  etat.nouvelles.set("p1", [{ text: "Pièce reçue", visitOn: "2026-12-21" }]);
  expect(await page()).toContain("Passage prévu lundi 21/12/2026 : Pièce reçue · passage à noter");
  etat.pannes.set("p1", "2026-12-27");
  expect(await page()).not.toContain("à noter");
});
