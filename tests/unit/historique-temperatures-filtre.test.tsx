/** C12-231 : un filtre sans résultat ne fait pas croire que les relevés n'ont pas été faits. */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const etat = vi.hoisted(() => ({ total: 0 }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/session", () => ({ requirePage: async () => ({ ctx: {} }) }));
vi.mock("@/lib/auth/permissions", () => ({ hasPermission: () => true }));
vi.mock("@/app/(app)/scope-data", () => ({
  loadScope: async () => ({
    establishmentIds: ["e1"],
    establishments: [{ id: "e1", name: "Bistrot" }],
    selection: "e1",
    period: { from: "2026-12-01", to: "2026-12-27" },
  }),
}));
vi.mock("@/lib/services/haccp/haccp-materiel", () => ({
  listEquipment: async () => [{ id: "q1", name: "Frigo", archivedAt: null }],
}));
vi.mock("@/lib/services/haccp/haccp-temperatures", () => ({
  listReadings: async () => [],
  readingCounts: async () => ({ total: etat.total, nonConform: 0, ecarts: 0, cancelled: 0 }),
}));
vi.mock("@/components/shell/period-filter", () => ({ ScopeFilter: () => null }));
vi.mock("@/components/ui/lien-ici", () => ({
  LienIci: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock("@/app/(app)/haccp/cancel-form", () => ({ CancelForm: () => null }));
vi.mock("@/app/(app)/haccp/actions", () => ({ cancelReadingAction: async () => ({}) }));

import TemperaturesPage from "@/app/(app)/haccp/temperatures/page";

const page = async (sp: Record<string, string>) =>
  renderToStaticMarkup(await TemperaturesPage({ searchParams: Promise.resolve(sp) })).replace(/&#x27;/g, "'");

beforeEach(() => {
  etat.total = 0;
});

it("sans filtre : aucun relevé n'a été fait, la page propose de les faire", async () => {
  const html = await page({});
  expect(html).toContain("aucun relevé n'a été enregistré sur ces dates");
  expect(html).toContain('href="/haccp/releves"');
});

it.each([
  [{ nc: "1" }, "Aucun relevé hors plage"],
  [{ eq: "q1" }, "Aucun relevé pour cet équipement"],
  [{ eq: "q1", nc: "1" }, "Aucun relevé hors plage"],
])("avec le filtre %j : « %s », et le lien retire le filtre en gardant les dates", async (sp, titre) => {
  const html = await page(sp as Record<string, string>);
  expect(html).toContain(titre);
  expect(html).not.toContain("n'a été enregistré");
  expect(html).not.toContain('href="/haccp/releves"');
  expect(html).toContain('href="/haccp/temperatures?e=e1&amp;from=2026-12-01&amp;to=2026-12-27"');
});
