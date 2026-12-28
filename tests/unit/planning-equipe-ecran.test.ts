import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const etat = vi.hoisted(() => ({ aSigner: 0 }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), useRouter: () => ({}) }));
vi.mock("@/lib/auth/session", () => ({ requirePage: async () => ({ ctx: {} }) }));
vi.mock("@/lib/team/access-parts", () => ({ isPlanningOnly: () => false }));
vi.mock("@/app/(app)/request-cache", () => ({ requestMyEmployee: async () => ({ firstName: "Ana" }) }));
vi.mock("@/lib/web/scope", () => ({ todayParis: () => "2026-12-24" }));
vi.mock("@/lib/services/team/signatures-signataire", () => ({
  mySignatures: async () =>
    Array.from({ length: etat.aSigner }, () => ({ status: "en_attente", expiresAt: new Date("2999-01-01") })),
}));
vi.mock("@/lib/services/team/employee-mon-planning", () => ({
  publishedWeek: async () => ({
    published: true,
    changedAt: null,
    days: [21, 22, 23, 24, 25, 26, 27].map((d) => `2026-12-${d}`),
    people: [
      {
        id: "a",
        name: "Ana Fictive",
        team: "Salle",
        isMe: true,
        shifts: [{ id: "s", date: "2026-12-24", startTime: "18:00", endTime: "23:00" }],
        absences: [{ date: "2026-12-24", kind: "repos_hebdo", part: "matin" }],
      },
    ],
    unassigned: [{ id: "u", date: "2026-12-24", startTime: "12:00", endTime: "15:00", team: "Cuisine" }],
  }),
}));
import { TeamPlanningScreen } from "@/components/team/my-space/team-planning-screen";

const page = async (sp: Record<string, string>) =>
  renderToStaticMarkup(
    await TeamPlanningScreen({ sp, base: "/mon-planning/equipe", signHref: "/mon-planning/documents" }),
  );

/** Mon espace › L'équipe (chantier appli Planning, tour 20). Données fictives. */
describe("Planning de l'équipe", () => {
  beforeEach(() => void (etat.aSigner = 0));

  it("vue Jour : l'absence d'une demi-journée ne se colle pas à l'horaire, le poste à pourvoir est montré", async () => {
    const html = await page({ vue: "jour", date: "2026-12-24" });
    expect(html).toContain("18:00 – 23:00 · ");
    expect(html).toContain("data-open-shift");
    expect(html).toContain("12:00 – 15:00");
    expect(await page({ vue: "jour", date: "2026-12-26" })).toContain("Personne n&#x27;est planifié");
  });

  it("documents à signer : le lien ouvre la page où ils se signent", async () => {
    etat.aSigner = 2;
    const html = await page({ vue: "semaine" });
    expect(html).toContain("2 documents à signer");
    expect(html).toContain('href="/mon-planning/documents"');
  });

  it("« Aujourd'hui » seulement hors de la semaine en cours", async () => {
    expect(await page({ vue: "semaine", date: "2026-12-21" })).not.toContain("Aujourd&#x27;hui");
    expect(await page({ vue: "semaine", date: "2026-12-28" })).toContain("Aujourd&#x27;hui");
  });
});
