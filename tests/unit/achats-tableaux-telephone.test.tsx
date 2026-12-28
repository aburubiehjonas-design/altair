/**
 * Tableaux des Achats au téléphone (audit 360°, chantier 03) : ce que chaque carte dit, lu dans la page rendue.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CreditTable, type CreditView } from "@/app/(app)/achats/avoirs/credit-table";
import { Offres } from "@/app/(app)/achats/prix/[itemId]/offres";
import { TableauDuStock } from "@/app/(app)/stocks/tableau";
import { D } from "@/lib/finance";

vi.mock("server-only", () => ({}));

/** Cases d'une ligne : classe et texte, dans l'ordre. */
const cases = (html: string) =>
  [...html.matchAll(/<td([^>]*)>(.*?)<\/td>/gs)].map(([, attrs, body]) => ({
    label: /data-label="([^"]*)"/.exec(attrs!)?.[1] ?? null,
    classe: /class="([^"]*)"/.exec(attrs!)?.[1] ?? "",
    texte: body!
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  }));

describe("tableaux des Achats au téléphone", () => {
  it("stock : le dernier prix dit son unité (C03-280)", () => {
    const row = (name: string, unit: string, source: string) => ({
      item: { id: name, name, unit, family: null, category: "food" },
      price: { price: "12", date: "2026-12-01", supplier: "Primeur", source },
      status: "inconnu",
    });
    const props = {
      est: "e",
      rows: [row("Basilic", "botte", "catalogue"), row("Beurre", "kg", "facture")],
      own: new Map(),
      incoming: new Map(),
      noInventory: true,
      withLevels: false,
    } as unknown as Parameters<typeof TableauDuStock>[0];
    const prix = cases(renderToStaticMarkup(<TableauDuStock {...props} />)).filter(
      (c) => c.label === "Dernier prix HT",
    );
    expect(prix.map((c) => c.texte.replace(/\s/g, " "))).toEqual(["12,00 € / botte · cat.", "12,00 € / kg"]);
  });

  it("avoirs : statut à côté du numéro, et le numéro de commande a la place de s'écrire (C03-281, C03-286)", () => {
    const r: CreditView = {
      id: "1",
      number: "DA-2026-0001",
      establishment: null,
      date: "11/12/2026",
      supplier: "Primeur",
      order: "BC-2026-0003",
      asked: "26,23 €",
      received: "",
      remaining: "26,23 €",
      tone: "warning",
      status: "À envoyer",
      waiting: null,
    };
    const c = cases(renderToStaticMarkup(<CreditTable rows={[r]}>{null}</CreditTable>));
    expect(c.find((x) => x.label === "Statut")!.classe).toContain("-order-1");
    expect(c.find((x) => x.label === "Commande")!.classe).toContain("case-large");
  });

  it("offres d'un produit : la meilleure offre se lit à côté du fournisseur (C03-279)", () => {
    const offre = (id: string, prix: string, best: boolean) => ({
      best,
      reason: null,
      gapPct: new D(best ? 0 : 10),
      normalized: new D(prix),
      offer: {
        supplierName: `Fournisseur ${id}`,
        excluded: null,
        offer: {
          id,
          label: null,
          supplierRef: null,
          priceHt: prix,
          contentQuantity: "1",
          contentUnit: "botte",
          priceDate: null,
        },
      },
    });
    const props = {
      cmp: {
        base: { label: "par botte" },
        rows: [offre("A", "10", true), offre("B", "11", false)],
        lastPaid: null,
        saving: {
          key: "k",
          label: "Économie",
          value: null,
          unit: "EUR",
          status: "missing",
          reliability: "none",
          formula: "",
          sources: [],
          period: { from: "2026-01-01", to: "2026-12-26" },
          lastSyncAt: null,
          computedAt: "2026-12-26T00:00:00Z",
          validation: "not_validated",
          evidence: [],
          warnings: [],
          isDemo: false,
        },
      },
      history: new Map(),
      unit: "botte",
      canDelete: false,
    } as unknown as Parameters<typeof Offres>[0];
    const premiere = cases(renderToStaticMarkup(<Offres {...props} />)).filter((c) => c.label === null);
    expect(premiere.map((c) => c.texte)).toEqual(["Fournisseur A meilleure offre", "Fournisseur B"]);
  });
});
