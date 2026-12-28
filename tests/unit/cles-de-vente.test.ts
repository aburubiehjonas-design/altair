import { describe, expect, it } from "vitest";
import { buildTickets, computeSalesDetail, type DetailLineInput } from "@/lib/finance";
import { keysOf, ticketKeyOf } from "@/lib/finance/sales-detail-commun";

/** Vitesse, tour 96 : clés partagées entre les lignes d'un ticket, lignes de ticket écrites à la demande. */
const ligne = (n: number, est: string, jour: string, ticket: string): DetailLineInput =>
  ({
    id: `l${n}`,
    establishmentId: est,
    businessDate: jour,
    ticketRef: ticket,
    amountHt: "10.0000",
    amountTtc: "11.0000",
    vatRate: "0.1000",
    vatAmount: "1.0000",
    covers: null,
    paymentMethod: null,
    status: "real_validated",
    batchId: "lot",
    formatVersion: 2,
    quantity: "1.000",
    product: "Plat",
  }) as DetailLineInput;

/** Même numéro de ticket sur deux restaurants et deux jours, lignes dans le désordre. */
const lignes = () =>
  Array.from({ length: 24 }, (_, n) =>
    ligne(n, n % 2 ? "e1" : "e2", n % 3 ? "2026-03-01" : "2026-03-02", n % 4 < 2 ? "7" : " 7 "),
  );

describe("clés de vente", () => {
  it("restent celles de la ligne, même quand jours et restaurants alternent", () => {
    for (const x of [...lignes(), ...lignes().reverse()]) {
      const attendu = { ticket: ticketKeyOf(x), day: `${x.establishmentId}|${x.businessDate}` };
      expect(keysOf(x)).toEqual(attendu);
      expect(keysOf(x)).toEqual(attendu);
    }
  });

  it("quatre tickets distincts comptés, et non douze ni un", async () => {
    const detail = await computeSalesDetail({
      period: { from: "2026-03-01", to: "2026-03-31" },
      lines: lignes(),
      lastSyncAt: null,
      isDemo: false,
    });
    expect(detail.kpis.tickets.value).toBe("4");
    expect(detail.kpis.revenueHt.value).toBe("240.00");
  });

  it("un ticket recopié garde toutes ses lignes", () => {
    const tickets = buildTickets(lignes());
    expect(tickets).toHaveLength(4);
    const copie = JSON.parse(JSON.stringify({ ...tickets[0]! }));
    expect(copie.lines).toHaveLength(tickets[0]!.lines.length);
    expect(tickets.flatMap((t) => t.lines.map((l) => l.id))).toHaveLength(24);
    expect(copie.lines[0]).toMatchObject({ amountHt: "10.00", amountTtc: "11.00", product: "Plat" });
  });
});
