import { expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import LeaveCountersPage from "@/app/(app)/equipe/conges/page";
import { diffVariables, type VariableRow } from "@/lib/team/month-close";

const etat = vi.hoisted(() => ({ total: "2.50", repos: 0 }));
vi.mock("server-only", () => ({}));
vi.mock("@/components/ui/phone-cards.css", () => ({}));
vi.mock("@/lib/auth/session", () => ({ requirePage: async () => ({ ctx: {} }) }));
vi.mock("@/lib/auth/permissions", async (o) => ({ ...(await o<object>()), hasPermission: () => false }));
vi.mock("@/app/(app)/scope-data", () => ({
  loadScope: async () => ({ establishments: [{ id: "e", name: "Un" }], establishmentIds: ["e"], selection: "e" }),
}));
vi.mock("@/components/ui/submit-on-change", () => ({ SubmitOnChange: () => null }));
vi.mock("@/components/help/mots-du-tableau", () => ({ MotsDuTableau: () => null }));
vi.mock("@/lib/services/team/leave", () => ({
  getLeaveSettings: async () => null,
  leaveCounters: async () => [
    {
      employee: { id: "s", name: "Ana Fictive", team: "Salle", establishment: "Un" },
      contractKind: "cdi",
      settings: { cpUnit: "ouvrables" },
      rc: { shown: true, balanceMin: etat.repos },
      cp: {
        eligible: true,
        toConfirm: false,
        periodStart: "2026-06-01",
        periodEnd: "2027-05-31",
        countedThrough: "2026-11-30",
        acquiredPrev: "0.00",
        takenPrev: "0.00",
        balancePrev: "0.00",
        acquiredCur: "2.50",
        takenCur: "0.00",
        balanceCur: "2.50",
        total: etat.total,
        upcoming: "0.00",
        projected: "2.50",
      },
    },
  ],
}));

const page = async (total: string, repos: number) => {
  Object.assign(etat, { total, repos });
  return renderToStaticMarkup(await LeaveCountersPage({ searchParams: Promise.resolve({}) }));
};

it("repos compensateur négatif : l'alerte parle d'heures de repos, pas de jours de congés (C12-168)", async () => {
  const repos = await page("2.50", -120);
  expect(repos).toContain("1 salarié avec un repos compensateur négatif");
  expect(repos).not.toContain("jours acquis");
  const conges = await page("-3.00", 0);
  expect(conges).toContain("Plus de jours pris que de jours acquis");
  expect(conges).not.toContain("repos compensateur négatif");
});

it("mois envoyé : les mêmes absences dans un autre ordre ne sont pas une modification (C12-169)", () => {
  const ligne = (absences: string) =>
    [{ employeeId: "s", name: "Ana", team: "Salle", values: { absences } }] as unknown as VariableRow[];
  const envoye = ligne("CP 1 j (le 09/12) · Maladie 1 j (le 01/12)");
  expect(diffVariables(envoye, ligne("Maladie 1 j (le 01/12) · CP 1 j (le 09/12)"), true)).toEqual([]);
  expect(diffVariables(envoye, ligne("Maladie 1 j (le 01/12) · CP 2 j (du 09/12 au 10/12)"), true)).toHaveLength(1);
});
