import { describe, expect, it } from "vitest";
import { PER_PAGE, invoicesShown, owedBy } from "@/lib/billing/invoice-list";
import { revenueByMonth } from "@/lib/services/billing/revenue";

const rows = Array.from({ length: 60 }, (_, k) => ({
  number: `ALT-2027-${String(k + 1).padStart(4, "0")}`,
  place: `Café ${k + 1}`,
  buyer: k === 7 ? "Crêperie du Port" : "Société fictive",
  ttcCents: k === 7 ? 119520 : 29880,
}));
const shown = (q: string, page = 1) => invoicesShown(rows, { q, page, client: (r) => r.buyer });

it("un seul virement pour plusieurs factures : le total dû par le client les trouve toutes (C14-207)", () => {
  const deux = rows.map((r, k) => ({ ...r, compte: k === 3 || k === 41 ? "groupe" : `c${k}` }));
  const cherche = (q: string) =>
    invoicesShown(deux, { q, page: 1, client: (r) => r.buyer, payer: (r) => r.compte }).rows.map((r) => r.number);
  expect(owedBy(deux, (r) => r.compte).get("groupe")).toEqual({ count: 2, ttc: 59760 });
  expect(cherche("597,60 €")).toEqual(["ALT-2027-0004", "ALT-2027-0042"]);
  expect(shown("597,60").total).toBe(0);
});

describe("listes de factures de l'Admin (C14-171)", () => {
  it("montre une page à la fois, et la dernière si la page demandée n'existe plus", () => {
    expect(shown("")).toMatchObject({ total: 60, page: 1, pages: 3 });
    expect(shown("").rows).toHaveLength(PER_PAGE);
    expect(shown("", 9)).toMatchObject({ page: 3 });
    expect(shown("", 9).rows).toHaveLength(10);
    expect(invoicesShown([], { q: "", page: 2, client: () => "" })).toMatchObject({ rows: [], page: 1, pages: 1 });
  });
  it("trouve par référence, client sans accent, restaurant ou montant exact du relevé", () => {
    const numbers = (q: string) => shown(q).rows.map((r) => r.number);
    expect(numbers("2027-0042")).toEqual(["ALT-2027-0042"]);
    expect(numbers("creperie")).toEqual(["ALT-2027-0008"]);
    expect(numbers("cafe 33")).toEqual(["ALT-2027-0033"]);
    for (const q of ["1195,20", "1 195,20 €", "1195.20"]) expect(numbers(q)).toEqual(["ALT-2027-0008"]);
    expect(shown("95,20").total).toBe(0);
    expect(shown("298,80").total).toBe(59);
  });
});

it("revenus de 24 000 factures : juste, et sans relire chaque facture douze fois (C14-170)", () => {
  const invoices = Array.from({ length: 24_000 }, (_, k) => {
    const m = String((k % 12) + 1).padStart(2, "0");
    return {
      subscriptionId: `s${Math.floor(k / 12)}`,
      kind: "facture" as const,
      status: "payee" as const,
      issuedOn: `2027-${m}-10`,
      periodStart: `2027-${m}-01`,
      periodEnd: `2027-${m}-28`,
      htCents: 24900,
      ttcCents: 29880,
      paidAt: new Date(`2027-${m}-15T12:00:00Z`),
    };
  });
  let reads = 0;
  const counted = invoices.map((i) => ({
    ...i,
    get paidAt() {
      reads++;
      return i.paidAt;
    },
  }));
  const rows = revenueByMonth(counted, "2027-12-20");
  expect(rows).toHaveLength(12);
  expect(rows[0]).toEqual({
    month: "2027-01",
    billedHt: 49_800_000,
    receivedTtc: 59_760_000,
    places: 2000,
    joined: 2000,
    left: 0,
  });
  expect(rows[11]).toMatchObject({ month: "2027-12", places: 2000, joined: 0, left: 0 });
  expect(reads).toBeLessThanOrEqual(48_000);
});
