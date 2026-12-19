import { describe, expect, it } from "vitest";
import { archiveToCsv, normalizeRate, parisDateTime } from "@/lib/cashpad/convert";
import { normalizeBaseUrl, parseArchive } from "@/lib/cashpad/client";
import { parseSalesImport } from "@/lib/imports/sales-format";

// Caisse Cashpad (v0.634.11) : conversion d'une clôture en ventes ALTAIR v2. Aucun réseau.
const tax = (rate: number, ttc: number, ht: number) => ({ rate, total_with_taxes: ttc, total_without_taxes: ht });
const archive = (receipts: unknown[]) =>
  parseArchive({
    sequential_id: 12,
    range_begin_date: "2026-12-18T10:00:00+01:00",
    range_end_date: "2026-12-19T01:30:00+01:00",
    total: { total_with_taxes: 99 },
    receipts,
  });
const ticket = {
  id: "a1",
  sequential_id: 501,
  date_closed: "2026-12-18T12:31:00+01:00",
  cancelled: false,
  total_with_taxes: 39,
  nb_seats: 2,
  owner: { name: "Julie" },
  table: 12,
  consumptionmode: { name: "Sur place" },
  items: [
    {
      quantity: 2,
      final_price: 29,
      unit_price: 14.5,
      product: { name: "Plat du jour", id: "P1" },
      taxes: [tax(10, 29, 26.36)],
    },
    { quantity: 1, final_price: 10, unit_price: 10, product: { name: "Vin", id: "P2" }, taxes: [tax(20, 10, 8.33)] },
  ],
  taxes: [tax(10, 29, 26.36), tax(20, 10, 8.33)],
  payments: [
    { paymentmethod: { name: "CB" }, amount: 30 },
    { paymentmethod: { name: "Espèces" }, amount: 9 },
  ],
};

describe("Cashpad : conversion d'une clôture", () => {
  it("garde les lignes, la TVA, le serveur, la table, les couverts et les paiements", () => {
    const r = archiveToCsv(archive([ticket]), "eur");
    expect(r.tickets).toBe(1);
    expect(r.totalTtc.toFixed(2)).toBe("39.00");
    const p = parseSalesImport(r.csv!, { format: "v2", today: "2026-12-19" });
    expect(p.errors).toEqual([]);
    expect(p.rows).toHaveLength(2);
    expect(p.rows[0]).toMatchObject({
      businessDate: "2026-12-18",
      ticketRef: "CP-501",
      product: "Plat du jour",
      productCode: "P1",
      serverName: "Julie",
      tableLabel: "12",
      channel: "sur_place",
      covers: 2,
      soldTime: "12:31:00",
    });
    expect(p.payments.map((x) => [x.method, x.amountTtc])).toEqual([
      ["CB", "30.00"],
      ["Espèces", "9.00"],
    ]);
    expect(p.totals.ttc).toBe("39.00");
  });

  it("lit les montants en centimes quand le restaurant l'a confirmé", () => {
    const cents = {
      ...ticket,
      total_with_taxes: 3900,
      items: [
        { ...ticket.items[0], final_price: 2900, taxes: [tax(10, 2900, 2636)] },
        { ...ticket.items[1], final_price: 1000, taxes: [tax(20, 1000, 833)] },
      ],
      taxes: [],
      payments: [{ paymentmethod: { name: "CB" }, amount: 3900 }],
    };
    const r = archiveToCsv(archive([cents]), "cents");
    expect(r.totalTtc.toFixed(2)).toBe("39.00");
    expect(parseSalesImport(r.csv!, { format: "v2" }).errors).toEqual([]);
  });

  it("ignore un ticket annulé, et passe par le récapitulatif de TVA si les lignes ne tombent pas juste", () => {
    const remise = { ...ticket, sequential_id: 502, total_with_taxes: 35, payments: [] };
    remise.taxes = [tax(10, 26, 23.64), tax(20, 9, 7.5)];
    const r = archiveToCsv(archive([{ ...ticket, sequential_id: 503, cancelled: true }, remise]), "eur");
    expect(r.cancelled).toBe(1);
    expect(r.summarized).toBe(1);
    const p = parseSalesImport(r.csv!, { format: "v2" });
    expect(p.errors).toEqual([]);
    expect(p.totals.ttc).toBe("35.00");
    expect(p.rows.every((x) => x.product === "Ticket (détail des produits indisponible)")).toBe(true);
  });

  it("refuse un ticket dont rien ne tombe juste, sans bloquer les autres", () => {
    const faux = { ...ticket, sequential_id: 504, total_with_taxes: 50, taxes: [tax(10, 40, 36.36)] };
    const r = archiveToCsv(archive([ticket, faux]), "eur");
    expect(r.tickets).toBe(1);
    expect(r.refused[0]).toMatch(/^Ticket 504 : /);
  });

  it("ramène les taux de TVA écrits 10, 0,1 ou 1000", () => {
    expect([normalizeRate("10"), normalizeRate("0.1"), normalizeRate("1000"), normalizeRate("5.5")]).toEqual([
      "10",
      "10",
      "10",
      "5.5",
    ]);
    expect(normalizeRate("7")).toBeNull();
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
