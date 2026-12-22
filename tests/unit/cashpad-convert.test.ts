import { describe, expect, it } from "vitest";
import { allocateCents, archiveToCsv, normalizeRate, parisDateTime } from "@/lib/cashpad/convert";
import { D } from "@/lib/finance";
import { normalizeBaseUrl, parseArchive } from "@/lib/cashpad/client";
import { parseSalesImport } from "@/lib/imports/sales-format";

// Caisse Cashpad (v0.635.2, v0.799.0) : conversion d'une clôture en ventes ALTAIR v2. Aucun réseau.
// Nombres au format de la doc officielle Cashpad : entiers × 1 000 (29 € = 29000 ; quantité 2 = 2000 ; 10 % = 100).
const k = (eur: number) => Math.round(eur * 1000);
const tax = (rate: number, ttc: number, ht: number) => ({
  rate: rate * 10,
  total_with_taxes: k(ttc),
  total_without_taxes: k(ht),
});
const archive = (receipts: unknown[]) =>
  parseArchive({
    sequential_id: 12,
    range_begin_date: "2026-12-18T10:00:00+01:00",
    range_end_date: "2026-12-19T01:30:00+01:00",
    total: { total_with_taxes: k(99) },
    receipts,
  });
const ticket = {
  id: "a1",
  sequential_id: 501,
  date_closed: "2026-12-18T12:31:00+01:00",
  cancelled: false,
  staff: false,
  total_with_taxes: k(39),
  nb_seats: 2,
  owner: { name: "Julie" },
  table: 12,
  consumptionmode: { name: "Sur place" },
  items: [
    {
      type: "product",
      quantity: 2000,
      final_price: k(29),
      unit_price: k(14.5),
      product: { name: "Plat du jour", id: "P1" },
      taxes: [tax(10, 29, 26.36)],
    },
    {
      type: "product",
      quantity: 1000,
      final_price: k(10),
      unit_price: k(10),
      product: { name: "Vin", id: "P2" },
      taxes: [tax(20, 10, 8.33)],
    },
  ],
  taxes: [tax(10, 29, 26.36), tax(20, 10, 8.33)],
  payments: [
    { paymentmethod: { name: "CB" }, amount: k(30) },
    { paymentmethod: { name: "Espèces" }, amount: k(9) },
  ],
};
const parse = (csv: string) => parseSalesImport(csv, { format: "v2", today: "2026-12-19" });

describe("Cashpad : conversion d'une clôture", () => {
  it("garde les lignes, les quantités, la TVA, le serveur, la table, les couverts et les paiements (× 1 000)", () => {
    const r = archiveToCsv(archive([ticket]));
    expect(r.tickets).toBe(1);
    expect(r.totalTtc.toFixed(2)).toBe("39.00");
    const p = parse(r.csv!);
    expect(p.errors).toEqual([]);
    expect(p.rows).toHaveLength(2);
    expect(p.rows[0]).toMatchObject({
      businessDate: "2026-12-18",
      ticketRef: "CP-501",
      product: "Plat du jour",
      productCode: "P1",
      quantity: "2.000",
      vatRate: "0.1000",
      serverName: "Julie",
      tableLabel: "12",
      channel: "sur_place",
      covers: 2,
      soldTime: "12:31:00",
    });
    expect(p.rows[1]).toMatchObject({ product: "Vin", quantity: "1.000", vatRate: "0.2000" });
    expect(p.payments.map((x) => [x.method, x.amountTtc])).toEqual([
      ["CB", "30.00"],
      ["Espèces", "9.00"],
    ]);
    expect(p.totals.ttc).toBe("39.00");
  });

  it("exemple de la doc Cashpad : 318000 = 318 €, et non 318 000 € ni 3 180 €", () => {
    const one = {
      ...ticket,
      total_with_taxes: 318000,
      items: [{ ...ticket.items[0], quantity: 6000, final_price: 318000, taxes: [tax(10, 318, 289.09)] }],
      taxes: [tax(10, 318, 289.09)],
      payments: [{ paymentmethod: { name: "CB" }, amount: 318000 }],
    };
    const r = archiveToCsv(archive([one]));
    expect(r.totalTtc.toFixed(2)).toBe("318.00");
    expect(parse(r.csv!).rows[0]).toMatchObject({ quantity: "6.000", amountTtc: "318.00" });
  });

  it("repas du personnel : hors chiffre d'affaires, comme chez Cashpad, et comptés à part", () => {
    const r = archiveToCsv(archive([ticket, { ...ticket, sequential_id: 509, staff: true }]));
    expect(r).toMatchObject({ tickets: 1, staff: 1 });
    expect(r.totalTtc.toFixed(2)).toBe("39.00");
  });

  it("formule : son prix est réparti sur ses plats, au prorata de leur prix hors formule, chacun à son taux", () => {
    const formule = {
      ...ticket,
      sequential_id: 510,
      total_with_taxes: k(20),
      items: [
        {
          id: "L1",
          type: "menu",
          quantity: 1000,
          final_price: k(20),
          product: { name: "Formule midi", id: "M1" },
          taxes: [tax(10, 15.5, 14.09), tax(20, 4.5, 3.75)],
        },
        {
          id: "L2",
          type: "product",
          menu: "L1",
          quantity: 1000,
          final_price: 0,
          menu_value_incl_taxes: k(16),
          product: { name: "Burger", id: "P3" },
          taxes: [],
          menu_value_taxes: [tax(10, 16, 14.55)],
        },
        {
          id: "L3",
          type: "product",
          menu: "L1",
          quantity: 1000,
          final_price: 0,
          menu_value_incl_taxes: k(4),
          product: { name: "Coca", id: "P4" },
          taxes: [tax(20, 0, 0)],
        },
      ],
      taxes: [tax(10, 15.5, 14.09), tax(20, 4.5, 3.75)],
      payments: [{ paymentmethod: { name: "CB" }, amount: k(20) }],
    };
    const r = archiveToCsv(archive([formule]));
    expect(r).toMatchObject({ tickets: 1, spread: 1, summarized: 0 });
    const p = parse(r.csv!);
    expect(p.errors).toEqual([]);
    expect(p.rows.map((x) => [x.product, x.amountTtc, x.vatRate])).toEqual([
      ["Burger", "16.00", "0.1000"],
      ["Coca", "4.00", "0.2000"],
    ]);
    expect(p.totals.ttc).toBe("20.00");
  });

  it("remise sur tout le ticket : répartie sur les lignes au centime, total exact", () => {
    const remise = { ...ticket, sequential_id: 502, total_with_taxes: k(35), discount: { discount_total: k(4) } };
    remise.payments = [{ paymentmethod: { name: "CB" }, amount: k(35) }];
    const r = archiveToCsv(archive([remise]));
    expect(r).toMatchObject({ tickets: 1, spread: 1, summarized: 0 });
    const p = parse(r.csv!);
    expect(p.errors).toEqual([]);
    expect(p.rows.map((x) => [x.product, x.amountTtc])).toEqual([
      ["Plat du jour", "26.03"],
      ["Vin", "8.97"],
    ]);
    expect(p.totals.ttc).toBe("35.00");
  });

  it("ignore un ticket annulé, et passe par le récapitulatif de TVA si les lignes ne tombent pas juste sans remise", () => {
    const ecart = { ...ticket, sequential_id: 502, total_with_taxes: k(35), payments: [] };
    ecart.taxes = [tax(10, 26, 23.64), tax(20, 9, 7.5)];
    const r = archiveToCsv(archive([{ ...ticket, sequential_id: 503, cancelled: true }, ecart]));
    expect(r.cancelled).toBe(1);
    expect(r.summarized).toBe(1);
    const p = parse(r.csv!);
    expect(p.errors).toEqual([]);
    expect(p.totals.ttc).toBe("35.00");
    expect(p.rows.every((x) => x.product === "Ticket (détail des produits indisponible)")).toBe(true);
  });

  it("refuse un ticket dont rien ne tombe juste, sans bloquer les autres", () => {
    const faux = { ...ticket, sequential_id: 504, total_with_taxes: k(50), taxes: [tax(10, 40, 36.36)] };
    const r = archiveToCsv(archive([ticket, faux]));
    expect(r.tickets).toBe(1);
    expect(r.refused[0]).toMatch(/^Ticket 504 : /);
  });

  it("taux de TVA au format Cashpad (fraction × 1 000)", () => {
    expect(["200", "100", "55", "21", "0"].map(normalizeRate)).toEqual(["20", "10", "5.5", "2.1", "0"]);
    expect(normalizeRate("10")).toBeNull();
    expect(normalizeRate("70")).toBeNull();
  });

  it("répartition au centime : la somme tombe toujours juste", () => {
    const parts = allocateCents(new D("10"), [new D(1), new D(1), new D(1)]);
    expect(parts.map((x) => x.toFixed(2))).toEqual(["3.34", "3.33", "3.33"]);
    expect(allocateCents(new D("1"), [new D(0), new D(0)]).map((x) => x.toFixed(2))).toEqual(["0.50", "0.50"]);
  });

  it("date et heure de Paris, avec ou sans fuseau", () => {
    expect(parisDateTime("2026-12-18T23:30:00Z")).toEqual({ date: "2026-12-19", time: "00:30" });
    expect(parisDateTime("2026-12-18 12:05:00")).toEqual({ date: "2026-12-18", time: "12:05" });
  });

  it("n'appelle que les serveurs Cashpad, en https", () => {
    expect(normalizeBaseUrl("")).toBe("https://www6.cashpad.net");
    expect(normalizeBaseUrl("www6.cashpad.net/api")).toBe("https://www6.cashpad.net");
    for (const bad of [
      "http://www6.cashpad.net",
      "https://evil.example",
      "https://127.0.0.1",
      "https://cashpad.net.evil.io",
    ])
      expect(() => normalizeBaseUrl(bad)).toThrow();
  });
});
