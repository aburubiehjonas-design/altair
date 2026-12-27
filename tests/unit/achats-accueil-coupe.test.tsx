import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/session", () => ({ requirePage: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/achats/accueil",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push() {}, refresh() {} }),
}));

import { AFaireMaintenant, Budgets } from "@/app/(app)/achats/accueil/accueil-blocs";
import { gestesDuMoment } from "@/app/(app)/achats/accueil/accueil-gestes";

type Demande = Parameters<typeof gestesDuMoment>[0];
const demande = (transmit: number, drafts: number, canOrder = true) =>
  gestesDuMoment({
    s: { ctx: { role: "purchasing", organizationId: "o", userId: "u", establishmentIds: null } },
    establishmentIds: ["e1"],
    estName: new Map([["e1", "Le Bistrot"]]),
    canOrder,
    transmit: Array.from({ length: transmit }, (_, i) => ({
      id: `t${i}`,
      supplierName: "Primeur",
      establishmentName: "Le Bistrot",
      state: { kind: "aucun" },
    })),
    days: [],
    unfinished: Array.from({ length: drafts }, (_, i) => ({
      id: `d${i}`,
      supplierName: "Marée",
      establishmentId: "e1",
    })),
    firstSent: false,
  } as unknown as Demande);

describe("accueil Achats : une liste coupée le dit (C12-148)", () => {
  it.each([
    [0, 0, 0, false],
    [5, 3, 8, false],
    [9, 0, 8, true],
    [8, 1, 8, true],
    [0, 4, 3, true],
  ])("%i à transmettre, %i brouillons : %i lignes, reste %s", async (transmit, drafts, lignes, reste) => {
    const { now, left } = await demande(transmit, drafts);
    expect(now).toHaveLength(lignes);
    expect(left).toBe(reste);
  });

  it("un compte en lecture seule n'a ni ligne ni lien pour des commandes qu'il ne peut pas finir", async () => {
    expect(await demande(12, 5, false)).toEqual({ now: [], left: false });
  });

  it("le lien « tout voir » n'apparaît que s'il en reste", async () => {
    const { now } = await demande(1, 0);
    expect(renderToStaticMarkup(<AFaireMaintenant now={now} left />)).toContain("tout voir");
    expect(renderToStaticMarkup(<AFaireMaintenant now={now} left={false} />)).not.toContain("tout voir");
  });

  it("au-delà de six restaurants, les budgets disent combien ont été lus", () => {
    const texte = (total: number) =>
      renderToStaticMarkup(<Budgets withBudget={[]} estName={new Map()} total={total} />).replace(/<!-- -->/g, "");
    expect(texte(9)).toContain("6 restaurants sur 9 lus ici");
    expect(texte(6)).not.toContain("lus ici");
  });
});
