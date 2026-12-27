import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/app/(app)/fournisseurs/actions", () => ({}));
vi.mock("@/app/(app)/fournisseurs/[id]/tarifs/actions", () => ({}));

import type { PreviewRow } from "@/app/(app)/fournisseurs/[id]/tarifs/actions";
import { linesToCheck } from "@/app/(app)/fournisseurs/[id]/tarifs/use-price-choice";
import { PackageTable } from "@/app/(app)/fournisseurs/importer/package-parts";

const row = (line: number, status: string, itemId: string | null = `i${line}`) =>
  ({ line, status, itemId, newPrice: itemId ? "12.3400" : null }) as unknown as PreviewRow;

describe("Tarif d'un fournisseur : « Tout cocher »", () => {
  const rows = [
    row(1, "hausse"),
    row(2, "unite_differente"),
    row(3, "unite_differente"),
    row(4, "non_reconnu", null),
    row(5, "identique"),
  ];

  it("laisse décochés les prix d'une autre unité que la fiche (C12-272)", () => {
    expect(linesToCheck(rows, new Set())).toEqual([1, 5]);
  });

  it("garde celui que la personne a coché après vérification", () => {
    expect(linesToCheck(rows, new Set([3]))).toEqual([1, 3, 5]);
  });
});

describe("Import depuis un autre établissement : jours de livraison", () => {
  const html = (deliveryDays: number[]) =>
    renderToStaticMarkup(
      <PackageTable
        suppliers={
          [
            {
              key: "k",
              name: "Fournisseur fictif",
              deliveryDays,
              orderEmails: [],
              minOrderHt: null,
              deliveryFeeHt: null,
              leadTimeDays: null,
              orderCutoff: null,
              orderNote: null,
              offers: 0,
              existingId: null,
              archived: false,
            },
          ] as unknown as Parameters<typeof PackageTable>[0]["suppliers"]
        }
        skip={new Set()}
        onToggle={() => {}}
        refs={{}}
        onRef={() => {}}
      />,
    );

  it("des jours jamais renseignés ne sont pas une livraison tous les jours (C12-275)", () => {
    expect(html([])).toContain("Jours de livraison non renseignés");
    expect(html([])).not.toContain("tous les jours");
    expect(html([1, 3])).toContain("Livre lun, mer");
    expect(html([1, 2, 3, 4, 5, 6, 7])).toContain("Livre tous les jours");
  });
});
