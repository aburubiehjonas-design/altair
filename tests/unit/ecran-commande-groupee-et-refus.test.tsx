import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Money } from "@/lib/finance";

/** Audit 360°, chantier 12, tour 132 : ce que disent la fiche d'une commande groupée et la liste des écarts HACCP. */
const h = vi.hoisted(() => ({
  group: {} as unknown,
  gaps: [] as unknown[],
  can: new Set<string>(),
  closed: [] as string[],
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("introuvable");
  },
}));
vi.mock("@/lib/auth/session", () => ({
  requirePage: async () => ({ ctx: { organizationId: "o1" }, org: { name: "Groupe Test" } }),
}));
vi.mock("@/lib/auth/permissions", async (load) => ({
  ...(await load<object>()),
  hasPermission: (_: unknown, p: string) => h.can.has(p),
}));
vi.mock("@/app/(app)/scope-data", () => ({
  loadScope: async () => ({ establishments: [{ id: "e1", name: "Bistrot" }], selection: "e1" }),
}));
vi.mock("@/lib/services/purchasing/order-groups", async (load) => ({
  ...(await load<object>()),
  getOrderGroup: async () => h.group,
  groupEmailText: () => ({ subject: "Objet", body: "Corps" }),
}));
vi.mock("@/lib/services/purchasing/orders-lecture", () => ({ closedDeliveryDays: async () => h.closed }));
vi.mock("@/lib/services/purchasing/purchases-fournisseurs", () => ({ orderMailboxes: () => [] }));
vi.mock("@/lib/services/account/structure", () => ({ listEstablishments: async () => [] }));
vi.mock("@/components/purchasing/other-establishment", () => ({
  OTHER: Symbol("autre"),
  OtherEstablishment: () => null,
  unlessOtherEstablishment: (p: unknown) => p,
}));
vi.mock("@/app/(app)/achats/commandes-groupees/actions", () => ({
  addEstablishmentAction: "ajouter",
  cancelGroupAction: "annuler",
  confirmGroupAction: "confirmer",
  rescheduleGroupAction: "deplacer",
  sendGroupAction: "valider",
  setGroupDateAction: "dater",
}));
vi.mock("@/app/(app)/haccp/auto-actions", () => ({
  closeCorrectiveActionAction: "clore",
  closeFalseGapsAction: "faux",
  decideCorrectiveActionAction: "decider",
  reportCorrectiveActionAction: "signaler",
}));
vi.mock("@/lib/services/haccp/haccp-corrective", () => ({
  correctiveCounts: async () => ({ ouvertes: h.gaps.length, closes: 0 }),
  listCorrectiveActions: async () => h.gaps,
}));
vi.mock("@/lib/services/haccp/haccp-false-gaps", () => ({ falseReadingGaps: async () => [] }));
vi.mock("@/lib/services/haccp/haccp-pannes-sonde", () => ({ dureesDesEcarts: async () => new Map() }));
vi.mock("@/lib/services/compliance/maintenance-gaps", () => ({ gapEquipment: async () => new Map() }));
vi.mock("@/components/ui/ailleurs", () => ({ Ailleurs: () => null }));
vi.mock("@/components/ui/lien-ici", () => ({ LienIci: () => null }));
vi.mock("@/components/ui/establishment-picker", () => ({ EstablishmentPicker: () => null }));
vi.mock("@/components/ui/dans-le-volet", () => ({ DansLeVolet: () => null }));
vi.mock("@/components/ui/action-form", () => ({
  ActionForm: ({ action, submit, confirm }: { action: string; submit: string; confirm?: string }) => (
    <i>{`[${action}|${submit}|${confirm ?? ""}]`}</i>
  ),
}));

const DAY = "2027-01-08";
const order = (name: string, status: string, expectedDate = DAY) => ({
  order: { id: name, number: null, status, expectedDate, linesHt: "10", deliveryFeeHt: "0", totalHt: "10" },
  establishment: { id: name, name },
  lines: [],
  backorders: [],
});
const group = (status: string, orders: ReturnType<typeof order>[]) => ({
  group: { id: "g1", number: null, status, expectedDate: DAY, comment: null },
  status,
  unpriced: [],
  franco: null,
  supplier: { name: "Maison Test", phone: null },
  orders,
  items: [],
  totals: { linesHt: Money.zero(), feeHt: Money.zero(), totalHt: Money.zero(), unpriced: 0 },
});
const groupPage = async (g: unknown) => {
  h.group = g;
  const { default: Page } = await import("@/app/(app)/achats/commandes-groupees/[id]/page");
  return renderToStaticMarkup(await Page({ params: Promise.resolve({ id: "g1" }) }));
};
beforeEach(() => {
  h.can = new Set(["purchases.manage"]);
  h.closed = [];
});

describe("commande groupée", () => {
  it("envoi interrompu : le dit, ne propose plus une date refusée, et n'affirme pas que rien n'est parti (C12-261)", async () => {
    const html = await groupPage(group("draft", [order("Un", "sent"), order("Deux", "draft")]));
    expect(html).toContain("Envoi interrompu\u00a0: 1 bon est déjà validé");
    expect(html).not.toContain("[dater|");
    expect(html).toContain("Annuler le reste");
    expect(html).not.toContain("Rien n&#x27;a encore été envoyé");
  });
  it("brouillon entier : la date et l'annulation restent comme avant", async () => {
    const html = await groupPage(group("draft", [order("Un", "draft"), order("Deux", "draft")]));
    expect(html).not.toContain("Envoi interrompu");
    expect(html).toContain("[dater|Changer la date|]");
    expect(html).toContain("Rien n&#x27;a encore été envoyé");
  });
  it("restaurant fermé le jour livré : signalé aussi après l'envoi, plus une fois reçu (C12-262)", async () => {
    h.closed = ["2027-01-09"];
    const html = await groupPage(group("sent", [order("Un", "sent", "2027-01-09"), order("Deux", "sent")]));
    expect(html).toContain(
      "Restaurant noté fermé le jour de la livraison\u00a0: Un le 09/01/2027. Demandez un autre jour",
    );
    expect(await groupPage(group("sent", [order("Un", "received", "2027-01-09")]))).not.toContain("noté fermé");
  });
  it("tous les bons annulés : ne demande plus de compléter des bons (C12-264)", async () => {
    const html = await groupPage(group("sent", []));
    expect(html).toContain("Aucun bon actif dans cette commande.");
    expect(html).not.toContain("complétez les bons");
  });
});

describe("statut d'une commande groupée (C12-260)", () => {
  it("suit ses bons une fois envoyée", async () => {
    const { groupStatus } = await import("@/lib/services/purchasing/order-groups");
    expect(groupStatus("draft", ["sent", "draft"])).toBe("draft");
    expect(groupStatus("sent", [])).toBe("cancelled");
    expect(groupStatus("sent", ["sent", "confirmed"])).toBe("sent");
    expect(groupStatus("sent", ["confirmed", "confirmed"])).toBe("confirmed");
    expect(groupStatus("sent", ["received", "sent"])).toBe("partial");
    expect(groupStatus("sent", ["received", "received"])).toBe("received");
  });
});

describe("écart HACCP refusé par le responsable (C12-263)", () => {
  const gap = (over: object) => ({
    action: {
      id: "a1",
      title: "Frigo à 9 °C",
      detail: null,
      detectedAt: new Date("2026-12-20T10:00:00Z"),
      source: "releve",
      sourceId: null,
      closedAt: null,
      proposedAt: null,
      refusalNote: "Produits à jeter",
      ...over,
    },
    closedByName: null,
    createdByName: null,
    proposedByName: null,
  });
  const page = async () => {
    const { default: Page } = await import("@/app/(app)/haccp/actions-correctives/page");
    return renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }));
  };
  it("le refus et son motif se lisent sans déplier, même en consultation", async () => {
    h.can = new Set();
    h.gaps = [gap({})];
    const html = await page();
    expect(html).toContain("Refusée, à refaire");
    expect(html).toContain("Produits à jeter");
  });
  it("jamais refusé : reste « À traiter »", async () => {
    h.gaps = [gap({ refusalNote: null })];
    const html = await page();
    expect(html).toContain("À traiter</");
    expect(html).not.toContain("Refusé");
  });
});
