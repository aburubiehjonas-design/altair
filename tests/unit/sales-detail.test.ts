import { souffleur } from "@/lib/web/souffleur";
import { describe, expect, it } from "vitest";
import { Money, buildTickets, computeSalesDetail, isoWeekday, queryTickets, type DetailLineInput } from "@/lib/finance";

// Données fictives uniquement.
const nov = { from: "2026-11-01", to: "2026-11-30" };
const oct = { from: "2026-10-01", to: "2026-10-31" };
let n = 0;
const line = (over: Partial<DetailLineInput>): DetailLineInput => ({
  id: `l${++n}`,
  establishmentId: "E1",
  businessDate: "2026-11-02",
  ticketRef: "T1",
  amountHt: "10.00",
  vatRate: "0.1000",
  vatAmount: "1.00",
  amountTtc: "11.00",
  covers: null,
  paymentMethod: null,
  status: "real_unvalidated",
  batchId: "b1",
  formatVersion: 2,
  ...over,
});

// Lundi 2/11 midi : T1 (Julie, table 12, 2 couverts) ; T2 (Marc, table 4) ; mardi 3/11 soir : T3 (Julie, table 12, remboursement partiel).
const lines: DetailLineInput[] = [
  line({
    ticketRef: "T1",
    soldTime: "12:31:00",
    service: "Midi",
    serverName: "Julie",
    tableLabel: "12",
    channel: "sur_place",
    product: "Plat du jour",
    category: "Cuisine",
    quantity: "2.000",
    amountHt: "26.36",
    vatAmount: "2.64",
    amountTtc: "29.00",
    covers: 2,
    lineRef: "1",
  }),
  line({
    ticketRef: "T1",
    soldTime: "12:35:00",
    service: "Midi",
    serverName: "Julie",
    tableLabel: "12",
    channel: "sur_place",
    product: "Verre de vin",
    category: "Boissons",
    quantity: "2.000",
    amountHt: "8.33",
    vatRate: "0.2000",
    vatAmount: "1.67",
    amountTtc: "10.00",
    discountTtc: "2.00",
    covers: 0,
    lineRef: "2",
  }),
  line({
    ticketRef: "T1",
    soldTime: "13:10:00",
    service: "Midi",
    serverName: "Julie",
    tableLabel: "12",
    channel: "sur_place",
    product: "Café gourmand",
    quantity: "1.000",
    amountHt: "0.00",
    vatAmount: "0.00",
    amountTtc: "0.00",
    compTtc: "6.50",
    covers: 0,
    lineRef: "3",
  }),
  line({
    ticketRef: "T2",
    soldTime: "12:50:00",
    service: "Midi",
    serverName: "Marc",
    tableLabel: "4",
    channel: "sur_place",
    product: "plat du  jour",
    quantity: "1.000",
    amountHt: "13.18",
    vatAmount: "1.32",
    amountTtc: "14.50",
    covers: 1,
  }),
  line({
    ticketRef: "T3",
    businessDate: "2026-11-03",
    soldTime: "20:05:00",
    service: "Soir",
    serverName: "Julie",
    tableLabel: "12",
    channel: "sur_place",
    product: "Burger",
    quantity: "2.000",
    amountHt: "26.36",
    vatAmount: "2.64",
    amountTtc: "29.00",
    covers: 2,
  }),
  line({
    ticketRef: "T3",
    businessDate: "2026-11-03",
    soldTime: "20:40:00",
    service: "Soir",
    serverName: "Julie",
    tableLabel: "12",
    channel: "sur_place",
    product: "Burger",
    quantity: "-1.000",
    amountHt: "-13.18",
    vatAmount: "-1.32",
    amountTtc: "-14.50",
    covers: 0,
  }),
  line({ ticketRef: "HORS", businessDate: "2026-12-01" }),
];
const payments = [
  {
    establishmentId: "E1",
    businessDate: "2026-11-02",
    ticketRef: "T1",
    method: "CB",
    amountTtc: "30.00",
    status: "real_unvalidated" as const,
    batchId: "b1",
  },
  {
    establishmentId: "E1",
    businessDate: "2026-11-02",
    ticketRef: "T1",
    method: "Espèces",
    amountTtc: "9.00",
    status: "real_unvalidated" as const,
    batchId: "b1",
  },
  {
    establishmentId: "E1",
    businessDate: "2026-11-02",
    ticketRef: "T2",
    method: "CB",
    amountTtc: "10.00",
    status: "real_unvalidated" as const,
    batchId: "b1",
  },
];
const prevLines: DetailLineInput[] = [
  line({
    ticketRef: "P1",
    businessDate: "2026-10-05",
    product: "Plat du jour",
    quantity: "5.000",
    amountHt: "65.90",
    vatAmount: "6.60",
    amountTtc: "72.50",
  }),
  line({
    ticketRef: "P1",
    businessDate: "2026-10-05",
    product: "Tarte",
    quantity: "1.000",
    amountHt: "5.00",
    vatAmount: "0.50",
    amountTtc: "5.50",
  }),
];
const run = (over: Partial<Parameters<typeof computeSalesDetail>[0]> = {}) =>
  computeSalesDetail({
    period: nov,
    lines,
    lastSyncAt: null,
    isDemo: false,
    now: "2026-11-30T00:00:00Z",
    withServerDetail: true,
    ...over,
  });

describe("Tickets (FIN-SALES-006)", () => {
  const tickets = buildTickets(
    lines.filter((l) => l.businessDate <= nov.to),
    payments,
  );
  const t1 = tickets.find((t) => t.ticketRef === "T1")!;
  it("regroupe les lignes d'un ticket, totaux exacts, couverts du ticket, première heure", () => {
    expect(tickets).toHaveLength(3);
    expect(t1).toMatchObject({
      ht: "34.69",
      ttc: "39.00",
      vat: "4.31",
      covers: 2,
      items: "5.000",
      time: "12:31",
      service: "Midi",
      table: "12",
      channel: "sur_place",
      servers: ["Julie"],
      discountTtc: "2.00",
      compTtc: "6.50",
    });
    expect(t1.lines.map((l) => l.lineRef)).toEqual(["1", "2", "3"]);
    expect(t1.flags).toEqual(expect.arrayContaining(["comp", "discount"]));
    expect(t1.flags).not.toContain("payment_gap");
  });
  it("paiements rattachés ; écart signalé sans être corrigé", () => {
    expect(t1.payments.map((p) => [p.method, p.amountTtc])).toEqual([
      ["CB", "30.00"],
      ["Espèces", "9.00"],
    ]);
    const t2 = tickets.find((t) => t.ticketRef === "T2")!;
    expect(t2).toMatchObject({ paymentGapTtc: "-4.50" });
    expect(t2.flags).toContain("payment_gap");
  });
  it("ligne négative signalée (annulation ou remboursement)", () => {
    expect(tickets.find((t) => t.ticketRef === "T3")!.flags).toContain("refund");
  });
  it("tri par date décroissante puis heure", () => {
    expect(tickets.map((t) => t.ticketRef)).toEqual(["T3", "T2", "T1"]);
  });
  it("recherche par numéro ou produit (sans accents ni casse), filtre, tri par montant, pagination", () => {
    expect(queryTickets(tickets, { search: "CAFE" }).rows.map((t) => t.ticketRef)).toEqual(["T1"]);
    expect(queryTickets(tickets, { search: "t2" }).rows.map((t) => t.ticketRef)).toEqual(["T2"]);
    expect(queryTickets(tickets, { server: "marc" }).rows.map((t) => t.ticketRef)).toEqual(["T2"]);
    expect(queryTickets(tickets, { flag: "refund" }).rows.map((t) => t.ticketRef)).toEqual(["T3"]);
    expect(queryTickets(tickets, { sort: "amount_desc" }).rows[0]!.ticketRef).toBe("T1");
    expect(queryTickets(tickets, { sort: "amount_asc" }).rows.at(-1)!.ticketRef).toBe("T1");
    expect(queryTickets(tickets, { sort: "discount" }).rows[0]!.ticketRef).toBe("T1");
    const p = queryTickets(tickets, { pageSize: 2, page: 9 });
    expect(p).toMatchObject({ total: 3, pages: 2, page: 2 });
    expect(p.rows).toHaveLength(1);
  });
});

describe("Analyse des ventes détaillées (FIN-SALES-007 à 009)", async () => {
  const d = await run({ previousPeriod: oct, previousLines: prevLines });
  it("indicateurs : CA, tickets, ticket moyen, couverts, articles par ticket, remises, offerts, lignes négatives", () => {
    expect(d.kpis.revenueHt.value).toBe("61.05");
    expect(d.kpis.revenueTtc.value).toBe("68.00");
    expect(d.kpis.tickets).toMatchObject({ value: "3", reliability: "high" });
    expect(d.kpis.averageTicketTtc.value).toBe("22.67"); // 68,00 ÷ 3
    expect(d.kpis.covers.value).toBe("5");
    expect(d.kpis.averageCoverTtc.value).toBe("13.60");
    expect(d.kpis.itemsPerTicket.value).toBe("2.33"); // 7 ÷ 3
    expect(d.kpis.discountsTtc.value).toBe("2.00");
    expect(d.kpis.compsTtc.value).toBe("6.50");
    expect(d.kpis.refundLines.value).toBe("1");
    expect(d.previousKpis!.revenueHt.value).toBe("70.90");
  });
  it("produits : libellés regroupés sans casse ni espaces, quantités, prix moyen, taux de présence, comparaison", () => {
    const plat = d.products.rows.find((r) => r.label === "Plat du jour")!;
    expect(plat).toMatchObject({ rank: 1, previousRank: 1, category: "Cuisine" });
    expect(plat.quantity.value).toBe("3.000");
    expect(plat.ht.value).toBe("39.54");
    expect(plat.averagePriceTtc.value).toBe("14.50");
    expect(plat.tickets.value).toBe("2");
    expect(plat.attachRatePct.value).toBe("66.67");
    expect(plat.previousHt.value).toBe("65.90");
    expect(plat.previousQuantity.value).toBe("5.000");
    const burger = d.products.rows.find((r) => r.label === "Burger")!;
    expect(burger.quantity.value).toBe("1.000"); // 2 − 1 (remboursement)
    expect(burger.previousHt.value).toBe("0.00");
    expect(d.products.gone.map((g) => g.label)).toEqual(["Tarte"]);
    const total = Money.sum(d.products.rows.map((r) => Money.of(r.sharePct.value ?? "0")));
    expect(total.toFixed()).toBe("100.00");
  });
  it("grille jour × heure : moyenne par jour de vente, heures continues", () => {
    expect(isoWeekday("2026-11-02")).toBe(1);
    expect(d.heatmap.hours[0]).toBe(12);
    expect(d.heatmap.hours.at(-1)).toBe(20);
    expect(d.heatmap.hours).toHaveLength(9);
    const monNoon = d.heatmap.cells.find((c) => c.weekday === 1 && c.hour === 12)!;
    expect(monNoon.ht.value).toBe("47.87");
    expect(monNoon.tickets.value).toBe("2");
    const empty = d.heatmap.cells.find((c) => c.weekday === 1 && c.hour === 15)!;
    expect(empty.ht).toMatchObject({ value: null, status: "missing" });
    expect(d.heatmap.byWeekday[0]!.averageHt.value).toBe("47.87");
    expect(d.heatmap.byWeekday[6]!.averageHt.value).toBeNull();
    expect(d.heatmap.coverage.value).toBe("100.00");
  });
  it("services : tickets, ticket moyen, CA moyen par service", () => {
    const midi = d.services.rows.find((r) => r.label === "Midi")!;
    expect(midi.tickets.value).toBe("2");
    expect(midi.covers.value).toBe("3");
    expect(midi.averageTicketTtc.value).toBe("26.75");
    expect(midi.days.value).toBe("1");
    const soir = d.services.rows.find((r) => r.label === "Soir")!;
    expect(soir.refundLines.value).toBe("1");
  });
  it("serveurs : remises, taux de remise, lignes négatives ; masqués sans droit Équipe", async () => {
    const julie = d.servers!.rows.find((r) => r.label === "Julie")!;
    expect(julie.tickets.value).toBe("2");
    expect(julie.discountTtc.value).toBe("2.00");
    expect(julie.discountRatePct.value).toBe("3.60"); // 2 ÷ (53,50 + 2) × 100 = 3,6036
    const hidden = await run({ withServerDetail: false, filters: { server: "Julie" } });
    expect(hidden.servers).toBeNull();
    expect(hidden.serverHidden).toBe(true);
    expect(hidden.options.servers).toEqual([]);
    expect(hidden.kpis.tickets.value).toBe("3"); // filtre serveur ignoré sans droit
  });
  it("tables : rotation = tickets ÷ services occupés", () => {
    const t12 = d.tables.rows.find((r) => r.label === "12")!;
    expect(t12.tickets.value).toBe("2");
    expect(t12.occupations.value).toBe("2");
    expect(t12.rotation.value).toBe("1.00");
    expect(d.tables.rotation.value).toBe("1.00");
    expect(d.tables.rows.map((r) => r.label)).toEqual(["4", "12"]);
  });
  it("filtres : service, jour de semaine, table", async () => {
    expect((await run({ filters: { service: "midi" } })).kpis.tickets.value).toBe("2");
    expect((await run({ filters: { weekday: 2 } })).kpis.revenueHt.value).toBe("13.18");
    expect((await run({ filters: { table: "4" } })).kpis.tickets.value).toBe("1");
    const none = await run({ filters: { channel: "livraison" } });
    expect(none.kpis.revenueHt).toMatchObject({ value: null, status: "missing" });
    expect(none.kpis.revenueHt.warnings[0]).toMatch(/Aucune vente/);
  });
  it("ventes v1 seules : tableaux du détail « Donnée manquante » avec le motif v2, jamais 0", async () => {
    const v1 = await computeSalesDetail({
      period: nov,
      lines: [line({ formatVersion: 1, covers: 3 })],
      lastSyncAt: null,
      isDemo: false,
    });
    expect(v1.kpis.tickets.reliability).toBe("medium");
    expect(v1.products.rows).toEqual([]);
    expect(v1.products.coverage.warnings[0]).toMatch(/il faut la colonne/);
    expect(v1.heatmap.cells).toEqual([]);
    expect(v1.services.rows).toEqual([]);
    expect(v1.tables.rotation.value).toBeNull();
    expect(v1.kpis.discountsTtc).toMatchObject({ value: null, status: "missing" });
    expect(v1.kpis.itemsPerTicket.value).toBeNull();
  });
  it("service déduit de l'heure et des horaires réglés quand la colonne est vide", async () => {
    const sp = new Map([["E1", [{ name: "Déjeuner", start: "11:00", end: "15:00" }]]]);
    const r = await computeSalesDetail({
      period: nov,
      lines: [line({ soldTime: "12:00:00" })],
      servicePeriods: sp,
      lastSyncAt: null,
      isDemo: false,
    });
    expect(r.services.rows.map((x) => x.label)).toEqual(["Déjeuner"]);
  });
});

describe("Ventes détaillées : sommes en entiers exacts (audit vitesse 360°)", () => {
  // Montants à 4 et 5 décimales, négatifs, champs absents : chaque tableau doit retrouver la somme décimale de référence.
  const many = Array.from({ length: 400 }, (_, i) => {
    const sign = i % 17 === 0 ? "-" : "";
    return line({
      ticketRef: ` T${(i / 3) | 0} `,
      businessDate: `2026-11-${String(1 + (i % 28)).padStart(2, "0")}`,
      amountHt: `${sign}${i % 40}.${String((i * 37) % 10000).padStart(4, "0")}${i % 23 === 0 ? "7" : ""}`,
      amountTtc: `${sign}${i % 40}.9${String(i % 100).padStart(2, "0")}`,
      quantity: i % 11 === 0 ? null : `${sign}${1 + (i % 3)}.500`,
      discountTtc: i % 5 ? null : "1.2500",
      compTtc: i % 7 ? null : "3.1000",
      product: `Plat ${i % 9}`,
      serverName: ["Zoé", "Marc", "Lina"][i % 3]!,
      soldTime: `${11 + (i % 11)}:15:00`,
    });
  });
  const ref = (ls: DetailLineInput[], k: "amountHt" | "amountTtc") =>
    Money.sum(ls.map((x) => Money.of(x[k]))).toFixed();
  const run = (filters = {}) =>
    computeSalesDetail({ period: nov, lines: many, filters, withServerDetail: true, lastSyncAt: null, isDemo: false });

  it("totaux, produits et serveurs égalent la somme décimale des lignes", async () => {
    const r = await run();
    expect(r.kpis.revenueHt.value).toBe(ref(many, "amountHt"));
    expect(r.kpis.revenueTtc.value).toBe(ref(many, "amountTtc"));
    expect(r.kpis.refundLines.value).toBe(String(many.filter((x) => x.amountTtc.startsWith("-")).length));
    for (const p of r.products.rows) {
      const mine = many.filter((x) => x.product === p.label);
      expect([p.ht.value, p.ttc.value]).toEqual([ref(mine, "amountHt"), ref(mine, "amountTtc")]);
      expect(p.tickets.value).toBe(String(new Set(mine.map((x) => x.ticketRef + x.businessDate)).size));
    }
    expect(r.servers!.rows).toHaveLength(3);
    for (const s of r.servers!.rows)
      expect(s.ht.value).toBe(
        ref(
          many.filter((x) => x.serverName === s.label),
          "amountHt",
        ),
      );
  });

  it("les mêmes lignes relues avec un filtre, puis sans, donnent leurs propres chiffres", async () => {
    const zoe = many.filter((x) => x.serverName === "Zoé");
    expect((await run({ server: "ZOE" })).kpis.revenueHt.value).toBe(ref(zoe, "amountHt"));
    expect((await run()).kpis.revenueHt.value).toBe(ref(many, "amountHt"));
  });

  it("gros volume : mêmes chiffres, et le site répond entre deux tableaux (C13-210)", async () => {
    const gros = Array.from({ length: 100 }, () => many).flat();
    let tours = 0;
    let fini = false;
    const compter = () => {
      tours++;
      if (!fini) setImmediate(compter);
    };
    setImmediate(compter);
    const r = await computeSalesDetail({
      period: nov,
      lines: gros,
      souffler: souffleur(),
      withServerDetail: true,
      lastSyncAt: null,
      isDemo: false,
    });
    fini = true;
    expect(r.kpis.revenueHt.value).toBe(ref(gros, "amountHt"));
    expect(tours).toBeGreaterThan(2);
  });
});
