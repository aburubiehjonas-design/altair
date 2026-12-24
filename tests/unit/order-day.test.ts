import { describe, expect, it } from "vitest";
import { D } from "@/lib/finance";
import {
  coverageDays,
  deliveryFor,
  forecastConsumption,
  isoWeekdayOf,
  itemNeed,
  orderDayPlan,
  weekdayRevenue,
} from "@/lib/purchasing/order-day";

// 2026-11-30 est un lundi.
const MON = "2026-11-30";
const TUE_FRI = { deliveryDays: [2, 5], cutoff: "11:00", leadTimeDays: 1 };

describe("commandes du jour : qui commander aujourd'hui (FIN-PURCH-010)", () => {
  it("jours ISO et livraison obtenue selon le jour de commande", () => {
    expect(isoWeekdayOf(MON)).toBe(1);
    expect(isoWeekdayOf("2026-12-06")).toBe(7);
    expect(deliveryFor(MON, TUE_FRI)).toBe("2026-12-01"); // mardi
    expect(deliveryFor("2026-12-01", TUE_FRI)).toBe("2026-12-04"); // vendredi
    expect(deliveryFor(MON, { deliveryDays: [], cutoff: null, leadTimeDays: null })).toBe("2026-12-01"); // tous les jours, délai 1 par défaut
  });

  it("lundi avant 11 h : dernier jour pour la livraison de mardi, couvre jusqu'à vendredi", () => {
    const p = orderDayPlan(MON, "08:00", TUE_FRI);
    expect(p).toMatchObject({
      status: "a_commander",
      delivery: "2026-12-01",
      nextDelivery: "2026-12-04",
      nextOrderDay: "2026-12-03",
    });
    expect(coverageDays(MON, p)).toEqual(["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03"]);
  });

  it("lundi après l'heure limite : livraison de mardi manquée, prochaine commande jeudi", () => {
    expect(orderDayPlan(MON, "11:00", TUE_FRI)).toMatchObject({
      status: "heure_passee",
      delivery: "2026-12-04",
      nextOrderDay: "2026-12-03",
    });
  });

  it("mardi : rien ne presse, la commande de jeudi suffit", () => {
    expect(orderDayPlan("2026-12-01", "08:00", TUE_FRI)).toMatchObject({
      status: "pas_aujourdhui",
      nextOrderDay: "2026-12-03",
      delivery: "2026-12-04",
    });
  });

  it("délai de 2 jours et livraison le mercredi seulement : commander le lundi", () => {
    expect(orderDayPlan(MON, "07:00", { deliveryDays: [3], cutoff: null, leadTimeDays: 2 })).toMatchObject({
      status: "a_commander",
      delivery: "2026-12-02",
      nextDelivery: "2026-12-09",
    });
  });
});

describe("quantité à commander", () => {
  it("prévision + stock minimum − stock − déjà commandé, arrondie au colis supérieur", () => {
    const n = itemNeed({
      consumption: new D("12.5"),
      stock: new D("3"),
      incoming: new D("2"),
      minStock: new D("1"),
      targetStock: null,
      packSize: new D("6"),
    });
    expect(n.units!.toString()).toBe("8.5");
    expect(n.packs!.toString()).toBe("2");
    expect(n.basis).toBe("prevision");
  });

  it("sans prévision : stock cible ; stock suffisant : rien ; stock inconnu signalé", () => {
    expect(
      itemNeed({
        consumption: null,
        stock: new D("4"),
        incoming: new D(0),
        minStock: null,
        targetStock: new D("10"),
        packSize: null,
      }),
    ).toMatchObject({ basis: "stock_cible" });
    expect(
      itemNeed({
        consumption: null,
        stock: new D("4"),
        incoming: new D(0),
        minStock: null,
        targetStock: new D("10"),
        packSize: null,
      }).packs!.toString(),
    ).toBe("6");
    expect(
      itemNeed({
        consumption: new D("2"),
        stock: new D("5"),
        incoming: new D(0),
        minStock: null,
        targetStock: null,
        packSize: null,
      }).packs,
    ).toBeNull();
    const u = itemNeed({
      consumption: new D("2"),
      stock: null,
      incoming: new D(0),
      minStock: null,
      targetStock: new D("9"),
      packSize: null,
    });
    expect(u).toMatchObject({ stockUnknown: true, basis: "prevision" });
    expect(
      itemNeed({
        consumption: null,
        stock: null,
        incoming: new D(0),
        minStock: null,
        targetStock: null,
        packSize: null,
      }),
    ).toMatchObject({ packs: null, basis: "aucune" });
  });

  it("consommation prévue proportionnelle au CA attendu des jours couverts, jours fermés à zéro", () => {
    // Fenêtre : deux lundis à 1 000 €, deux samedis à 3 000 € ; 16 kg consommés pour 8 000 € de CA.
    const hist = [
      { date: "2026-11-16", amountHt: "1000" },
      { date: "2026-11-23", amountHt: "1000" },
      { date: "2026-11-21", amountHt: "3000" },
      { date: "2026-11-28", amountHt: "3000" },
    ];
    const byW = weekdayRevenue(hist);
    expect(byW.get(1)!.toString()).toBe("1000");
    expect(byW.get(6)!.toString()).toBe("3000");
    // Lundi 30/11 (1 000 €) + samedi 05/12 (3 000 €) → 4 000 € → 8 kg ; samedi fermé → 2 kg.
    const days = ["2026-11-30", "2026-12-05"];
    expect(forecastConsumption(new D(16), new D(8000), days, byW, new Set())!.toString()).toBe("8");
    expect(forecastConsumption(new D(16), new D(8000), days, byW, new Set(["2026-12-05"]))!.toString()).toBe("2");
    expect(forecastConsumption(new D(16), new D(0), days, byW, new Set())).toBeNull();
    // Un seul dimanche ouvert face à trois lundis : ouverture exceptionnelle, rien à commander pour les suivants (C19-156).
    const sunday = [...hist, { date: "2026-11-09", amountHt: "1000" }, { date: "2026-11-22", amountHt: "900" }];
    expect(weekdayRevenue(sunday).get(7)!.toString()).toBe("0");
  });
});

describe("planning fournisseurs à cocher (v0.351)", () => {
  it("décocher un jour quand rien n'est renseigné part des 7 jours", async () => {
    const { toggleDeliveryDay } = await import("@/lib/purchasing/order-day");
    expect(toggleDeliveryDay([], 7, false)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(toggleDeliveryDay([], 3, true)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
  it("cocher et décocher un jour", async () => {
    const { toggleDeliveryDay } = await import("@/lib/purchasing/order-day");
    expect(toggleDeliveryDay([2, 5], 4, true)).toEqual([2, 4, 5]);
    expect(toggleDeliveryDay([2, 4, 5], 4, false)).toEqual([2, 5]);
    expect(toggleDeliveryDay([2, 5], 2, true)).toEqual([2, 5]);
  });
  it("refuse de décocher le dernier jour et un jour inconnu", async () => {
    const { toggleDeliveryDay, DeliveryDaysError } = await import("@/lib/purchasing/order-day");
    expect(() => toggleDeliveryDay([3], 3, false)).toThrow(DeliveryDaysError);
    expect(() => toggleDeliveryDay([3], 8, true)).toThrow(DeliveryDaysError);
  });
  it("jours de commande déduits du délai", async () => {
    const { orderWeekdays } = await import("@/lib/purchasing/order-day");
    expect(orderWeekdays({ deliveryDays: [2, 5], cutoff: null, leadTimeDays: 2 })).toEqual([3, 7]);
    expect(orderWeekdays({ deliveryDays: [1], cutoff: null, leadTimeDays: null })).toEqual([7]);
  });
});
