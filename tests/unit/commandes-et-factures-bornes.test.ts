/** Rythme des fournisseurs et montants d'achat : résultats calculés à la main de part et d'autre des limites (tour 161). */
import { describe, expect, it } from "vitest";
import { D, Money } from "@/lib/finance";
import {
  assertFeeTiers,
  computePurchaseTotals,
  deliveryFee,
  dueDateFrom,
  packsFor,
  priceChangePct,
} from "@/lib/finance/purchase";
import {
  coverageDays,
  deliveryCalendar,
  deliveryFor,
  earliestDelivery,
  forecastConsumption,
  hasRhythm,
  isDeliverable,
  itemNeed,
  nextPreparation,
  normalizeDays,
  orderDayPlan,
  orderForDeliveryLabel,
  orderForDeliveryPairs,
  orderWeekdays,
  proposedDelivery,
  stillComingFrom,
  toggleDeliveryDay,
  weekdayRevenue,
} from "@/lib/purchasing/order-day";

// Le 30 novembre 2026 est un lundi.
const LUN = "2026-11-30";
const rythme = (deliveryDays: number[], leadTimeDays: number | null = 1, cutoff: string | null = null) => ({
  deliveryDays,
  leadTimeDays,
  cutoff,
});

describe("montants d'une facture d'achat", () => {
  it("ligne arrondie au centime vers le haut, TVA sur la somme du taux et non ligne par ligne", () => {
    const l = (quantity: string, unitPriceHt: string, vatRate: string) => ({ quantity, unitPriceHt, vatRate });
    // 3 × 1,335 = 4,005 → 4,01. Trois lignes de 0,15 à 10 % : 0,045 → 0,05 (0,06 si chaque ligne était arrondie).
    const t = computePurchaseTotals([
      l("1", "0.15", "0.10"),
      l("3", "1.335", "0.20"),
      l("1", "0.15", "0.10"),
      l("1", "0.15", "0.10"),
      l("1", "0", "0.055"),
    ]);
    expect(t.lines[1]!.lineHt.toFixed()).toBe("4.01");
    expect(t.byRate.map((r) => [r.rate.toFixed(3), r.ht.toFixed(), r.vat.toFixed(), r.ttc.toFixed()])).toEqual([
      ["0.200", "4.01", "0.80", "4.81"],
      ["0.100", "0.45", "0.05", "0.50"],
      ["0.055", "0.00", "0.00", "0.00"],
    ]);
    expect([t.ht.toFixed(), t.vat.toFixed(), t.ttc.toFixed()]).toEqual(["4.46", "0.85", "5.31"]);
  });

  it("refus : facture vide, quantité nulle ou négative, prix négatif ; la ligne est nommée", () => {
    const bon = { quantity: "1", unitPriceHt: "2", vatRate: "0.10" };
    expect(() => computePurchaseTotals([])).toThrow("au moins une ligne");
    expect(() => computePurchaseTotals([bon, { ...bon, quantity: "0" }])).toThrow("Ligne 2 : la quantité");
    expect(() => computePurchaseTotals([{ ...bon, quantity: "-1" }])).toThrow("Ligne 1 : la quantité");
    expect(() => computePurchaseTotals([{ ...bon, unitPriceHt: "-0.01" }])).toThrow("Ligne 1 : le prix unitaire");
    expect(() => computePurchaseTotals([bon, { ...bon, quantity: "x" }])).toThrow("quantité ligne 2");
    expect(() => computePurchaseTotals([bon, { ...bon, unitPriceHt: "x" }])).toThrow("prix unitaire ligne 2");
  });

  it("variation de prix à 0,1 %, échéance, colis", () => {
    expect(priceChangePct("8", "9")?.toFixed(1)).toBe("12.5");
    expect(priceChangePct("3", "2.9")?.toFixed(1)).toBe("-3.3");
    // 0,05 % exactement : arrondi vers le haut.
    expect(priceChangePct("1", "1.0005")?.toFixed(1)).toBe("0.1");
    expect(priceChangePct("0", "1")).toBeNull();
    expect(dueDateFrom("2026-01-31", 30)).toBe("2026-03-02");
    expect(dueDateFrom("2026-01-31", 0)).toBe("2026-01-31");
    expect(dueDateFrom("2026-01-31", null)).toBeNull();
    expect(packsFor(new D("12"), new D("6")).toFixed()).toBe("2");
    expect(packsFor(new D("12.01"), new D("6")).toFixed()).toBe("3");
    expect(packsFor(new D("12.01"), new D("0")).toFixed()).toBe("12.01");
    expect(packsFor(new D("12.01"), null).toFixed()).toBe("12.01");
  });

  it("frais de livraison : palier atteint au centime près, pourcentage arrondi, conditions refusées", () => {
    const tiers = [
      { from: "0", fee: "15" },
      { from: "100", fee: "7.505" },
      { from: "200", fee: "0" },
    ];
    const frais = (ht: string) => deliveryFee({ mode: "tiers", tiers }, Money.of(ht)).toFixed();
    expect([frais("99.99"), frais("100"), frais("199.99"), frais("200")]).toEqual(["15.00", "7.51", "7.51", "0.00"]);
    expect(deliveryFee({ mode: "tiers", tiers: tiers.slice(1) }, Money.of("99.99")).toFixed()).toBe("0.00");
    expect(deliveryFee({ mode: "tiers" }, Money.of("50")).toFixed()).toBe("0.00");
    // 5 % de 99,90 = 4,995 → 5,00.
    expect(deliveryFee({ mode: "percent", percent: "0.05" }, Money.of("99.90")).toFixed()).toBe("5.00");
    expect(deliveryFee({ mode: "percent" }, Money.of("99.90")).toFixed()).toBe("0.00");
    expect(deliveryFee({ mode: "fixed", fixed: "12.345" }, Money.of("1")).toFixed()).toBe("12.35");
    expect(deliveryFee({ mode: "fixed" }, Money.of("1")).toFixed()).toBe("0.00");
    expect(deliveryFee({ mode: "none", fixed: "9" }, Money.of("1")).toFixed()).toBe("0.00");
    expect(() => assertFeeTiers([tiers[1]!, tiers[1]!])).toThrow("Palier 2 : le seuil");
    expect(() => assertFeeTiers([{ from: "-1", fee: "0" }])).toThrow("Palier 1 : montants positifs");
    expect(() => assertFeeTiers([{ from: "0", fee: "-1" }])).toThrow("Palier 1 : montants positifs");
    expect(() => assertFeeTiers([{ from: "0", fee: "x" }])).toThrow("frais palier 1");
  });
});

describe("quand commander, quand être livré", () => {
  it("préparation d'une commande récurrente : aujourd'hui, sauf si elle est déjà faite", () => {
    expect(nextPreparation([1], null, LUN)).toBe(LUN);
    expect(nextPreparation([1], "2026-11-29", LUN)).toBe(LUN);
    expect(nextPreparation([1], LUN, LUN)).toBe("2026-12-07");
    expect(nextPreparation([7], LUN, LUN)).toBe("2026-12-06");
    expect(nextPreparation([], null, LUN)).toBeNull();
  });

  it("jours de livraison nettoyés ; délai nul, négatif ou inconnu", () => {
    expect(normalizeDays(["7", 1, 1, 0, 8, 2.5, "x"])).toEqual([1, 7]);
    expect(normalizeDays(null)).toEqual([]);
    expect(deliveryFor(LUN, rythme([], 0))).toBe(LUN);
    expect(deliveryFor(LUN, rythme([], -3))).toBe(LUN);
    expect(deliveryFor(LUN, rythme([], null))).toBe("2026-12-01");
    expect(deliveryFor(LUN, rythme([1], 1))).toBe("2026-12-07");
    expect(deliveryFor(LUN, rythme([1], 0))).toBe(LUN);
  });

  it("heure limite : à la minute dite, la commande part le lendemain", () => {
    const r = rythme([], 1, "11:00");
    expect(earliestDelivery(LUN, "10:59", r)).toBe("2026-12-01");
    expect(earliestDelivery(LUN, "11:00", r)).toBe("2026-12-02");
    expect(orderDayPlan(LUN, "10:59", r)).toEqual({
      status: "a_commander",
      delivery: "2026-12-01",
      nextDelivery: "2026-12-02",
      nextOrderDay: "2026-12-01",
      cutoff: "11:00",
    });
    expect(orderDayPlan(LUN, "11:00", r)).toEqual({
      status: "heure_passee",
      delivery: "2026-12-02",
      nextDelivery: "2026-12-03",
      nextOrderDay: "2026-12-01",
      cutoff: "11:00",
    });
    // Livré le vendredi, délai un jour : le lundi après l'heure limite, rien n'est manqué.
    expect(orderDayPlan(LUN, "11:00", rythme([5], 1, "11:00"))).toEqual({
      status: "pas_aujourdhui",
      delivery: "2026-12-04",
      nextDelivery: "2026-12-11",
      nextOrderDay: "2026-12-03",
      cutoff: "11:00",
    });
  });

  it("jours couverts : livraison suivante exclue, une semaine par défaut, 90 jours au plus", () => {
    const n = (delivery: string | null, nextDelivery: string | null) =>
      coverageDays(LUN, { delivery, nextDelivery }).length;
    expect(coverageDays(LUN, { delivery: "2026-12-01", nextDelivery: "2026-12-02" })).toEqual([LUN, "2026-12-01"]);
    expect(n("2026-12-01", null)).toBe(8);
    expect(n(null, null)).toBe(7);
    expect(n(LUN, LUN)).toBe(1);
    expect(n(LUN, "2027-02-28")).toBe(90);
    expect(n(LUN, "2027-03-31")).toBe(90);
    expect(stillComingFrom(LUN)).toBe("2026-11-16");
  });

  it("dates livrables : jour coché et délai tenu ; sans rythme connu, à partir de demain", () => {
    const libre = rythme([], null);
    expect([hasRhythm(libre), hasRhythm(rythme([1], null)), hasRhythm(rythme([], 0))]).toEqual([false, true, true]);
    expect(hasRhythm(rythme([], null, "11:00"))).toBe(true);
    expect([isDeliverable(LUN, LUN, "08:00", libre), isDeliverable("2026-12-01", LUN, "08:00", libre)]).toEqual([
      false,
      true,
    ]);
    const mardi = rythme([2], 1);
    const ok = (d: string) => isDeliverable(d, LUN, "08:00", mardi);
    expect([ok(LUN), ok("2026-12-01"), ok("2026-12-02"), ok("2026-12-08")]).toEqual([false, true, false, true]);
    expect(isDeliverable("2026-12-01", LUN, "08:00", rythme([], 2))).toBe(false);
    expect(isDeliverable("2026-12-02", LUN, "08:00", rythme([], 2))).toBe(true);
  });

  it("calendrier : 14 jours, allongé au-delà d'une semaine de délai, dès aujourd'hui pour une livraison du jour", () => {
    const cal = (lead: number | null) => deliveryCalendar(LUN, "08:00", rythme([], lead));
    expect([cal(null).length, cal(7).length, cal(8).length, cal(10).length]).toEqual([14, 14, 15, 17]);
    expect(cal(0)[0]).toEqual({ date: LUN, ok: true });
    expect(cal(1)[0]).toEqual({ date: "2026-12-01", ok: true });
    expect(
      cal(2)
        .slice(0, 2)
        .map((d) => d.ok),
    ).toEqual([false, true]);
  });

  it("date proposée : première livraison possible, sinon demain", () => {
    const now = new Date("2026-11-30T10:00:00Z"); // 11 h à Paris
    const s = (deliveryDays: number[] | null, orderCutoff: string | null, leadTimeDays: number | null) =>
      proposedDelivery({ deliveryDays, orderCutoff, leadTimeDays }, now);
    expect(s(null, null, null)).toBe("2026-12-01");
    expect(s([5], null, 1)).toBe("2026-12-04");
    expect(s([], "11:01", 1)).toBe("2026-12-01");
    expect(s([], "11:00", 1)).toBe("2026-12-02");
  });

  it("« commander tel jour pour tel jour », délai d'une semaine ou plus précisé", () => {
    expect(orderForDeliveryPairs(rythme([1, 7], 1))).toEqual([
      { order: 7, delivery: 1 },
      { order: 6, delivery: 7 },
    ]);
    expect(orderForDeliveryPairs(rythme([2], 9))).toEqual([{ order: 7, delivery: 2 }]);
    expect(orderForDeliveryPairs(rythme([], 0)).map((p) => p.order)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(orderForDeliveryLabel(rythme([2, 5], 2))).toBe("dim. pour mar. · mer. pour ven.");
    expect(orderForDeliveryLabel(rythme([2], 6))).toBe("mer. pour mar.");
    expect(orderForDeliveryLabel(rythme([2], 7))).toBe("mar. pour mar., commandé 7 jours avant");
    expect(orderForDeliveryLabel(rythme([], 0))).toBe("livre tous les jours, le jour même");
    expect(orderForDeliveryLabel(rythme([], 1))).toBe("livre tous les jours, le lendemain");
    expect(orderForDeliveryLabel(rythme([], 2))).toBe("livre tous les jours, 2 jours après");
    expect(orderForDeliveryLabel(rythme([], null))).toBeNull();
    expect(orderWeekdays(rythme([2, 5], 2))).toEqual([3, 7]);
  });

  it("cocher un jour : 1 à 7 seulement", () => {
    expect(toggleDeliveryDay([2], 1, true)).toEqual([1, 2]);
    expect(toggleDeliveryDay([2], 7, true)).toEqual([2, 7]);
    for (const j of [0, 8, 1.5]) expect(() => toggleDeliveryDay([2], j, true)).toThrow("Jour inconnu");
  });
});

describe("quantités à commander", () => {
  const besoin = (over: Partial<Parameters<typeof itemNeed>[0]> = {}) => {
    const n = itemNeed({
      consumption: null,
      stock: null,
      incoming: new D(0),
      minStock: null,
      targetStock: null,
      packSize: null,
      ...over,
    });
    return [n.packs?.toFixed() ?? null, n.units?.toFixed() ?? null, n.basis, n.stockUnknown];
  };
  it("la plus grande des deux bases l'emporte ; rien à commander quand le stock couvre tout juste", () => {
    const d = (n: number) => new D(n);
    // Prévision 30 + mini 5 − stock 10 − 4 livrés à temps = 21 ; cible 40 − 10 − 20 en commande = 10.
    const base = { consumption: d(30), stock: d(10), incoming: d(20), minStock: d(5), targetStock: d(40) };
    expect(besoin({ ...base, incomingInTime: d(4), packSize: d(6) })).toEqual(["4", "21", "prevision", false]);
    // Sans détail des livraisons à temps, tout ce qui est en commande compte : 30 + 5 − 10 − 20 = 5 ; la cible donne 10.
    expect(besoin(base)).toEqual(["10", "10", "stock_cible", false]);
    expect(besoin({ consumption: d(10), stock: d(10) })).toEqual([null, "0", "prevision", false]);
    expect(besoin({ consumption: d(10) })).toEqual(["10", "10", "prevision", true]);
    expect(besoin({ consumption: d(0), targetStock: d(5) })).toEqual([null, null, "aucune", true]);
    expect(besoin({ consumption: d(0), stock: d(0), targetStock: d(5) })).toEqual(["5", "5", "stock_cible", false]);
  });

  it("CA attendu par jour : une seule vente ne compte plus dès que les autres jours en ont trois", () => {
    const ventes = (lundis: number) => [
      { date: "2026-11-29", amountHt: "900" },
      ...Array.from({ length: lundis }, (_, i) => ({
        date: `2026-11-${String(2 + 7 * i).padStart(2, "0")}`,
        amountHt: String(100 * (i + 1)),
      })),
    ];
    const deux = weekdayRevenue(ventes(2));
    expect([deux.get(1)?.toFixed(), deux.get(7)?.toFixed()]).toEqual(["150", "900"]);
    const trois = weekdayRevenue(ventes(3));
    expect([trois.get(1)?.toFixed(), trois.get(7)?.toFixed()]).toEqual(["200", "0"]);
  });

  it("consommation prévue : au prorata du CA attendu, jours fermés exclus, quatre décimales", () => {
    const jours = [LUN, "2026-12-01", "2026-12-02"];
    const ca = new Map([
      [1, new D(100)],
      [2, new D(200)],
      [3, new D(400)],
    ]);
    // 10 consommés pour 300 de CA ; lundi 100 + mercredi 400 = 500 attendus → 16,6667.
    const c = (rev: string) => forecastConsumption(new D(10), new D(rev), jours, ca, new Set(["2026-12-01"]));
    expect(c("300")?.toFixed(4)).toBe("16.6667");
    expect(c("0")).toBeNull();
    expect(c("-1")).toBeNull();
  });
});
