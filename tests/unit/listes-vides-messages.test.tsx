/** C12-232, C12-233 : une liste vide dit ce qui a été cherché ; elle ne conclut pas que rien n'a jamais été enregistré. */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const droits = vi.hoisted(() => new Set<string>());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/session", () => ({ requirePage: async () => ({ ctx: {} }) }));
vi.mock("@/lib/auth/permissions", async (original) => ({
  ...(await original<object>()),
  hasPermission: (_: unknown, p: string) => droits.has(p),
}));
vi.mock("@/app/(app)/scope-data", () => ({
  loadScope: async () => ({
    establishmentIds: ["e1"],
    establishments: [{ id: "e1", name: "Bistrot" }],
    selection: "e1",
    period: { from: "2026-12-01", to: "2026-12-27" },
  }),
}));
vi.mock("@/components/ui/lien-ici", () => ({
  LienIci: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock("@/lib/services/finance/credit-requests-lecture", async (original) => ({
  ...(await original<object>()),
  listCreditRequests: async () => [],
}));
vi.mock("@/lib/services/purchasing/purchases-fournisseurs", async (original) => ({
  ...(await original<object>()),
  listSuppliers: async () => [{ id: "f1", name: "Maraîcher" }],
}));
vi.mock("@/lib/services/haccp/haccp-trace-lecture", async (original) => ({
  ...(await original<object>()),
  tracePage: async () => ({ rows: [], total: 0, pending: 0, page: 1, pages: 1, toComplete: null }),
}));
vi.mock("@/lib/services/haccp/haccp-opened", () => ({ expiredWatchStart: async () => "2026-12-26" }));
vi.mock("@/lib/services/haccp/haccp-sorties", () => ({ sortiesNotees: async () => new Map() }));
vi.mock("@/lib/services/haccp/haccp-livraisons-lecture", () => ({ receptionChoices: async () => null }));

import AvoirsPage from "@/app/(app)/achats/avoirs/page";
import TracabilitePage from "@/app/(app)/haccp/tracabilite/page";

type Page = (p: { searchParams: Promise<Record<string, string>> }) => Promise<React.ReactElement>;
// L'écran colle « : » et les guillemets à leur mot : les phrases se comparent sans tenir compte du type d'espace.
const lire = async (page: unknown, sp: Record<string, string> = {}) =>
  renderToStaticMarkup(await (page as Page)({ searchParams: Promise.resolve(sp) }))
    .replace(/&#x27;/g, "'")
    .replaceAll("\u00a0", " ");

beforeEach(() => {
  droits.clear();
  droits.add("purchases.manage");
});

it("avoirs : un filtre sans résultat propose de voir toutes les demandes", async () => {
  for (const sp of [{ statut: "ouvertes" }, { fournisseur: "f1" }] as Record<string, string>[]) {
    const html = await lire(AvoirsPage, sp);
    expect(html).toContain("Aucune demande ne correspond");
    expect(html).toContain('href="/achats/avoirs?e=e1"');
    expect(html).not.toContain("Aucune demande d'avoir");
  }
});

it("avoirs : sans filtre, seule une personne qui peut créer une demande est invitée à le faire", async () => {
  expect(await lire(AvoirsPage)).toContain("avec le bouton « Nouvelle demande »");
  droits.clear();
  const html = await lire(AvoirsPage);
  expect(html).toContain("Aucune demande d'avoir");
  expect(html).not.toContain("Nouvelle demande");
});

it("traçabilité : le message dit sur quelle durée porte la liste", async () => {
  expect(await lire(TracabilitePage)).toContain("Aucune étiquette ces 30 derniers jours");
  const html = await lire(TracabilitePage, { q: "saumon" });
  expect(html).toContain("3 dernières années");
  expect(html).not.toContain("Rien pour l'instant");
});
