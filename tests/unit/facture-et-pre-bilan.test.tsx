import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { InvoiceDetail } from "@/app/(app)/finance/factures/[id]/facture-commun";
import type { PreBilan } from "@/lib/services/finance/pre-bilan";

vi.mock("server-only", () => ({}));
vi.mock("@/components/ui/phone-cards.css", () => ({}));
vi.mock("@/app/(app)/finance/factures/[id]/actions", () => ({
  payStatusAction: async () => {},
  linkOrderAction: async () => {},
  editAction: async () => {},
  matchAction: async () => {},
  unmatchAction: async () => {},
  categoryAction: async () => {},
  validateAction: async () => {},
}));
vi.mock("@/components/finance/confirm-form", () => ({
  ConfirmForm: ({ message }: { message: string }) => <p>{message}</p>,
}));

import { InvoiceSummaryCard } from "@/app/(app)/finance/factures/[id]/facture-cartes";
import { InvoiceBankCard } from "@/app/(app)/finance/factures/[id]/facture-comptabilite";
import { LimitsNotice } from "@/app/(app)/finance/pre-bilan/pre-bilan-parties";
import { ResultTable } from "@/app/(app)/finance/pre-bilan/pre-bilan-tableaux";

const html = (x: React.ReactNode) => renderToStaticMarkup(x).replace(/[\u00a0\u202f]/g, " ");
const invoice = (over: object) =>
  ({
    record: { id: "f1", amount: "120.00", paymentStatus: "unpaid" },
    cancelled: false,
    row: null,
    deadline: null,
    rawPaymentStatus: "to_be_paid",
    candidates: [],
    matched: [],
    ...over,
  }) as unknown as InvoiceDetail;

describe("facture Pennylane (tour 138)", () => {
  it("annulée : le paiement ne dit plus « À payer » (C12-284)", () => {
    const cancelled = html(
      <InvoiceSummaryCard d={invoice({ cancelled: true, rawPaymentStatus: null })} write={false} />,
    );
    expect(cancelled).toContain(">Annulée<");
    expect(cancelled).not.toContain("À payer");
    expect(html(<InvoiceSummaryCard d={invoice({})} write={false} />)).toContain(">À payer<");
  });
  it("virement déjà parti : la question le dit avant de marquer payée (C12-283)", () => {
    expect(html(<InvoiceSummaryCard d={invoice({ rawPaymentStatus: "payment_emitted" })} write />)).toContain(
      "Un paiement est déjà en route dans Pennylane (Virement émis).",
    );
    expect(html(<InvoiceSummaryCard d={invoice({})} write />)).toContain("La facture sera marquée payée");
  });
  it("un paiement rapproché montre son montant", () => {
    const d = invoice({ matched: [{ externalId: "1", label: "VIR", date: "2026-12-09", amount: "-120.00" }] });
    expect(html(<InvoiceBankCard d={d} write={false} canWrite={false} />)).toContain("09/12/2026 · 120,00 €");
  });
  it("un oui ne sert qu'une fois et le bouton est bloqué pendant l'envoi (C12-282)", () => {
    const code = readFileSync("src/components/finance/confirm-form.tsx", "utf8");
    expect(code).toContain("<FormPending />");
    expect(code).toContain("queueMicrotask(consume)");
    expect(code).toContain("if (e.defaultPrevented) return consume();");
  });
});

describe("pré-bilan (tour 138)", () => {
  it("un impôt nul s'écrit « 0,00 € », sans signe moins (C12-286)", () => {
    const data = {
      fiscalEnd: { month: 12, known: true, mixed: false },
      finished: true,
      period: { from: "2026-01-01", to: "2026-12-31" },
      lines: [{ key: "tax", label: "Impôt", accounts: "695", current: "0.00", previous: "150.00" }],
    } as unknown as PreBilan;
    const table = html(<ResultTable data={data} year={2026} />);
    expect(table).toContain(">0,00 €<");
    expect(table).not.toContain("−0,00 €");
    expect(table).toContain("−150,00 €");
  });
  it("au-delà de cinq, les avertissements restent lisibles (C12-287)", () => {
    const seven = html(<LimitsNotice warnings={Array.from({ length: 7 }, (_, i) => `Avertissement n° ${i}`)} />);
    expect(seven).toContain("les 2 autres avertissements");
    expect(seven).toContain("Avertissement n° 6");
    expect(html(<LimitsNotice warnings={["a", "a"]} />)).not.toContain("<details");
  });
});
