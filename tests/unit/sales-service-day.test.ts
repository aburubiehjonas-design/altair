import { describe, expect, it } from "vitest";
import { buildTickets, computeSalesDetail, serviceMinutes, type DetailLineInput } from "@/lib/finance";

/** C19-071 : une vente de 00:30 appartient à la fin de la soirée, pas au matin. Données fictives. */
const sale = (ref: string, time: string | null, lineRef = "1"): DetailLineInput => ({
  id: `${ref}-${lineRef}`,
  establishmentId: "e1",
  businessDate: "2026-12-18",
  ticketRef: ref,
  amountHt: "10.00",
  amountTtc: "11.00",
  vatRate: "0.1",
  vatAmount: "1.00",
  covers: null,
  paymentMethod: null,
  status: "real_unvalidated",
  batchId: "b1",
  formatVersion: 2,
  soldTime: time,
  lineRef,
});

describe("journée de service des ventes", () => {
  it("00:30 vient après 23:50 ; 05:00 ouvre la journée", () => {
    expect(serviceMinutes("23:50")).toBeLessThan(serviceMinutes("00:30"));
    expect(serviceMinutes("05:00")).toBeLessThan(serviceMinutes("12:00"));
    expect(serviceMinutes("04:59")).toBeGreaterThan(serviceMinutes("23:59"));
  });

  it("tickets : la première heure et l'ordre suivent la soirée", () => {
    const t = buildTickets([
      sale("A", "00:20", "2"),
      sale("A", "23:40", "1"),
      sale("B", "00:45"),
      sale("C", "12:10"),
      sale("D", null),
    ]);
    expect(t.map((x) => x.ticketRef)).toEqual(["B", "A", "C", "D"]);
    expect(t.find((x) => x.ticketRef === "A")!.time).toBe("23:40");
  });

  it("affluence : 23 h puis 0 h, sans colonnes vides avant l'ouverture", async () => {
    const d = await computeSalesDetail({
      period: { from: "2026-12-18", to: "2026-12-18" },
      lines: [sale("A", "21:15"), sale("B", "23:40"), sale("C", "01:05")],
      lastSyncAt: null,
      isDemo: false,
    });
    expect(d.heatmap.hours).toEqual([21, 22, 23, 0, 1]);
    expect(d.heatmap.cells.find((c) => c.weekday === 5 && c.hour === 1)!.ht.value).toBe("10.00");
  });
});
