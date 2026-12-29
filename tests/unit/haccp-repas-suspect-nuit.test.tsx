import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { repasDuMoment } from "@/lib/haccp/service-time";

vi.mock("@/app/(app)/haccp/alerte/actions", () => ({ supplierRecallAction: vi.fn(), tiacAction: vi.fn() }));
vi.mock("@/app/(app)/haccp/offline-sync", () => ({
  haccpWait: () => 1000,
  useEnvoiGarde: (_action: unknown, etat: unknown) => [etat, vi.fn(), false],
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/haccp/alerte",
  useSearchParams: () => new URLSearchParams(),
}));

/** Tour 200 : à 0 h 30, le formulaire proposait le repas du lendemain ; les plats témoins du dîner n'étaient plus en tête. */
describe("suspicion d'intoxication déclarée après minuit", () => {
  it("propose le repas de la soirée, et laisse choisir jusqu'au jour même", async () => {
    const { TiacForm } = await import("@/app/(app)/haccp/alerte/forms");
    const repas = repasDuMoment(new Date("2026-12-28T23:30:00Z")).day;
    const html = renderToStaticMarkup(
      <TiacForm establishments={[{ id: "e1", name: "Brasserie" }]} selected="e1" today="2026-12-29" repas={repas} />,
    );
    const champ = html.match(/<input[^>]*name="mealDate"[^>]*>/)![0];
    expect(champ).toContain('value="2026-12-28"');
    expect(champ).toContain('max="2026-12-29"');
  });
});
