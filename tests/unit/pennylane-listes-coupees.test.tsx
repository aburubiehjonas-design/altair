import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/app/(app)/banque/actions", () => ({ paidAction: async () => ({}) }));

import { FacturesClients, TransactionsLues } from "@/app/(app)/banque/pennylane/pieces";
import type { PennylaneOverview } from "@/app/(app)/banque/pennylane/pennylane-commun";

/** C12-139 : la page Pennylane montre 50 pièces au plus ; elle dit quand il y en a davantage, et seulement dans ce cas. */
const pieces = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `p${i}`,
    externalId: `x${i}`,
    number: `F${i}`,
    label: null,
    date: "2026-12-01",
    amount: "10.00",
    paymentStatus: "paid",
  }));
const lecture = (total: number) =>
  ({
    customers: pieces(Math.min(total, 50)),
    transactions: pieces(Math.min(total, 50)),
    counts: { suppliers: 0, customers: total, transactions: total },
  }) as unknown as PennylaneOverview;

describe("listes de la page Pennylane", () => {
  it.each([
    ["factures clients", FacturesClients],
    ["transactions", TransactionsLues],
  ])("%s : liste coupée dite, liste entière sans mention", (_, Liste) => {
    expect(renderToStaticMarkup(<Liste o={lecture(120)} />)).toContain("(120, 50 dernières)");
    const entiere = renderToStaticMarkup(<Liste o={lecture(3)} />);
    expect(entiere).toContain("(3)");
    expect(entiere).not.toContain("dernières");
  });
});
