import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("server-only", () => ({}));
const lus = vi.hoisted(() => ({ conso: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ requirePage: async () => ({ ctx: {}, user: {} }) }));
vi.mock("@/lib/auth/permissions", async (o) => ({ ...(await o<object>()), hasPermission: () => false }));
vi.mock("@/lib/services/core/scope", () => ({ coversAllEstablishments: async () => false }));
vi.mock("@/app/(app)/scope-data", () => ({
  loadScope: async () => ({ establishments: [{ id: "e1", name: "Un" }], establishmentIds: ["e1"], selection: "e1" }),
}));
vi.mock("@/lib/services/purchasing/stock", () => ({
  countItems: async () => 0,
  listInventories: async () =>
    ["2026-12-20", "2026-11-30"].map((countDate, i) => ({
      inv: { id: `i${i}`, establishmentId: "e1", countDate, label: null, status: "validated", totalValue: "10" },
      establishmentName: "Un",
      lines: 1,
    })),
}));
vi.mock("@/lib/services/purchasing/stock-consommation", () => ({ consumptionBetween: lus.conso }));
vi.mock("@/lib/services/purchasing/valuation", () => ({ getValuationMethod: async () => "dernier_prix" }));
vi.mock("@/app/(app)/stocks/forms", () => ({ NewInventoryForm: () => null, ValuationForm: () => null }));
vi.mock("@/components/purchasing/module-header", () => ({ ModuleHeader: () => null }));
vi.mock("@/components/purchasing/status-tabs", () => ({ StatusTabs: () => null }));
vi.mock("@/app/(app)/fournisseurs/supplier-form", () => ({ SupplierForm: () => <i data-saisie /> }));
vi.mock("@/app/(app)/achats/actions", () => ({ archiveSupplierAction: "/archiver" }));

import StocksPage from "@/app/(app)/stocks/inventaires/page";
import { ModifierFournisseur } from "@/app/(app)/fournisseurs/[id]/modifier";
import { Money } from "@/lib/finance";

const lisible = (html: string) => html.replace(/[\s\u00a0\u202f]+/g, " ").replaceAll("&#x27;", "'");
const page = async (sp: Record<string, string>) =>
  lisible(renderToStaticMarkup(await StocksPage({ searchParams: Promise.resolve(sp) })));
const calcul = (transferts: string) => {
  const m = {
    opening: Money.of("100"),
    purchases: Money.of("250"),
    transfers: Money.of(transferts),
    closing: Money.of("50"),
    consumption: Money.of("300"),
  };
  return {
    unpricedDeliveries: [] as string[],
    opening: { inv: { countDate: "2026-11-30" }, lines: [] },
    closing: { inv: { countDate: "2026-12-20" }, lines: [] },
    byCategory: [{ category: "food", ...m }],
    total: m,
  };
};

/** Audit 360° base et code, tour 104. */
describe("consommation entre deux inventaires", () => {
  it("le même inventaire choisi deux fois : la page dit pourquoi rien n'est calculé (C12-173)", async () => {
    const html = await page({ debut: "i0", fin: "i0" });
    expect(html).toContain("Choisissez deux inventaires différents");
    expect(lus.conso).not.toHaveBeenCalled();
  });
  it("une livraison sans prix ni facture est nommée sous la consommation (C03-357)", async () => {
    lus.conso.mockResolvedValue({ ...calcul("0"), unpricedDeliveries: ["Crème crue"] });
    expect(await page({})).toContain("Reçus sans prix ni facture : Crème crue.");
    lus.conso.mockResolvedValue(calcul("0"));
    expect(await page({})).not.toContain("data-unpriced-deliveries");
  });
  it("les transferts comptés dans les achats sont annoncés, avec leur montant (C12-174)", async () => {
    lus.conso.mockResolvedValue(calcul("200"));
    expect(await page({})).toContain("comprend 200,00 € de transferts entre vos restaurants");
    lus.conso.mockResolvedValue(calcul("0"));
    expect(await page({})).not.toContain("data-transferts");
  });
});

describe("fournisseur supprimé (C12-175)", () => {
  const fiche = (deletedAt: Date | null) =>
    renderToStaticMarkup(
      <ModifierFournisseur
        sup={{ id: "s1", siret: "123", deletedAt, archivedAt: deletedAt } as never}
        families={[]}
        canManage
        canChangeShared={false}
        archiveQuestion={null}
        ouvert
      />,
    );
  it("sa fiche se lit sans formulaire : l'enregistrement est toujours refusé", () => {
    expect(fiche(null)).toContain("data-saisie");
    expect(fiche(new Date(0))).not.toContain("data-saisie");
    expect(fiche(new Date(0))).toContain("<dd>123</dd>");
  });
});
