import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AccessContext, Role } from "@/lib/auth/permissions";

vi.mock("@/lib/services/team/contract-trames", () => ({
  listTrames: async () => [
    {
      number: 1,
      pole: "Salle",
      position: "Serveur",
      expected: "Employé – Niveau 1 – Échelon 1",
      trame: { trameTitle: "Serveur", fileName: "serveur.docx", uploadedAt: new Date("2026-12-01T10:00:00Z") },
    },
  ],
}));
vi.mock("@/app/(app)/equipe/employeur/trames-actions", () => ({
  uploadTramesAction: async () => ({}),
  deleteTrameAction: async () => ({}),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh() {}, push() {} }),
  usePathname: () => "/rh/trames",
  useSearchParams: () => new URLSearchParams(),
}));

const { ContractTramesCard } = await import("@/components/team/contract-trames-card");
const rendu = async (role: Role) => {
  const ctx: AccessContext = { userId: "u", organizationId: "o", role, establishmentIds: null };
  return renderToStaticMarkup(await ContractTramesCard({ ctx, establishmentId: "e" }));
};

// Audit 360° C11-072 : le comptable et le contrôleur voyaient « Déposer » et finissaient sur « Accès refusé ».
describe("trames de contrat, selon les droits", () => {
  it.each(["accountant", "controller"] as Role[])("%s : la liste, sans bouton refusé ensuite", async (role) => {
    const html = await rendu(role);
    expect(html).toContain("Serveur");
    expect(html).toContain("Déposée");
    expect(html).not.toContain("Déposer");
    expect(html).not.toContain("Retirer");
    expect(html).not.toContain("/equipe/employeur/trame?");
  });

  it("le propriétaire garde tous les gestes", async () => {
    const html = await rendu("owner");
    expect(html).toContain("Déposer");
    expect(html).toContain("Retirer");
    expect(html).toContain("/equipe/employeur/trame?");
  });
});
