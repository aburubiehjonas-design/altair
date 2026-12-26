/** C12-141 : la page Catégories Pennylane dit combien de factures manquent au résultat, même quand sa liste s'arrête. */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/app/(app)/finance/categories-pennylane/actions", () => ({}));

import type { Apercu, Rapprochement } from "@/app/(app)/finance/categories-pennylane/categories-commun";
import { FacturesAConfirmer } from "@/app/(app)/finance/categories-pennylane/factures-a-confirmer";
import { AlerteNonComptees, FacturesNonComptees } from "@/app/(app)/finance/categories-pennylane/factures-non-comptees";

const facture = (i: number) => ({
  id: `f${i}`,
  date: "2026-12-01",
  number: `N${i}`,
  supplier: "Fournisseur fictif",
  amountHt: "10.00",
  reason: "sans catégorie",
});
const apercu = (lues: number, total: number): Apercu => ({
  rows: [],
  unsorted: Array.from({ length: lues }, (_, i) => facture(i)),
  unsortedCount: total,
  unsortedHt: "2500.00",
  notRead: 0,
  invoicesRead: total,
  connected: true,
  since: "2025-12-26",
});
const texte = (el: React.ReactElement) => renderToStaticMarkup(el).replace(/<[^>]+>/g, "");

describe("factures Pennylane non comptées", () => {
  it("le titre compte toutes les factures, pas seulement celles de la liste", () => {
    expect(texte(<AlerteNonComptees o={apercu(2, 250)} aRanger={0} />)).toContain("250 factures non comptées");
    expect(texte(<FacturesNonComptees o={apercu(2, 250)} />)).toContain("Les 2 plus récentes sur 250.");
  });

  it("liste entière : aucune phrase de plus", () => {
    expect(texte(<FacturesNonComptees o={apercu(2, 2)} />)).not.toContain("plus récentes");
  });

  it("seulement des catégories à ranger : jamais « 0 facture non comptée »", () => {
    const vu = texte(<AlerteNonComptees o={apercu(0, 0)} aRanger={2} />);
    expect(vu).toContain("2 catégories à ranger");
    expect(vu).not.toContain("non comptée");
  });
});

describe("décisions déjà prises", () => {
  const revue = (total: number): Rapprochement => ({
    toConfirm: [],
    decidedCount: total,
    decided: [
      {
        recordId: "r1",
        date: "2026-12-01",
        number: "N1",
        supplier: "Fournisseur fictif",
        decision: "same",
        altairNumber: "A1",
        decidedAt: new Date("2026-12-02T10:00:00Z"),
        decidedBy: null,
        coveredCount: 1,
        stale: false,
      },
    ],
  });
  it("dit quand seules les dernières sont montrées", () => {
    expect(texte(<FacturesAConfirmer review={revue(45)} canEdit={false} />)).toContain("(les 1 dernières sur 45)");
    expect(texte(<FacturesAConfirmer review={revue(1)} canEdit={false} />)).toContain("Décisions déjà prises (1)");
  });
});
