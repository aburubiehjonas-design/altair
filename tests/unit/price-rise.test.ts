import { describe, expect, it } from "vitest";
import {
  DEFAULT_PRICE_RISE,
  annualRiseImpact,
  fmtThreshold,
  isPriceRise,
  isRiseAlert,
  measureRise,
  priceChangePct,
  priceRiseStatus,
  resolvePurchaseControl,
  toDecimal,
} from "@/lib/finance";

describe("Seuil de hausse unifié (FIN-PURCH-004)", () => {
  it("défaut du cahier des charges : 5 % strict sur 90 jours", () => {
    expect(DEFAULT_PRICE_RISE).toEqual({ pct: "5", windowDays: 90 });
    const pct = priceChangePct("100", "105")!;
    expect(pct.toString()).toBe("5");
    expect(isPriceRise(pct, "5")).toBe(false);
    expect(isPriceRise(priceChangePct("100", "105.06"), "5")).toBe(true); // 5,1 %
    expect(isPriceRise(priceChangePct("100", "105.01"), "5")).toBe(false); // 5,0 % après arrondi à 0,1
    expect(priceChangePct("0", "1")).toBeNull();
    expect(isPriceRise(null, "5")).toBe(false);
    expect(() => toDecimal(0.1)).toThrow();
  });

  it("résout champ par champ : établissement, sinon organisation, sinon cahier des charges", () => {
    expect(resolvePurchaseControl(null, null)).toEqual({
      riseThresholdPct: "5",
      riseWindowDays: 90,
      receptionTolerancePct: null,
      priceTolerancePct: null,
      requireCustomerRef: false,
      origin: {
        riseThresholdPct: "cahier_des_charges",
        riseWindowDays: "cahier_des_charges",
        receptionTolerancePct: "defaut",
        priceTolerancePct: "defaut",
        requireCustomerRef: "defaut",
      },
    });
    const org = { riseThresholdPct: "20.00", riseWindowDays: null, receptionTolerancePct: "2.50" };
    const est = { riseThresholdPct: null, riseWindowDays: 30, receptionTolerancePct: null };
    expect(resolvePurchaseControl(org, est)).toEqual({
      riseThresholdPct: "20",
      riseWindowDays: 30,
      receptionTolerancePct: "2.5",
      priceTolerancePct: null,
      requireCustomerRef: false,
      origin: {
        riseThresholdPct: "organisation",
        riseWindowDays: "etablissement",
        receptionTolerancePct: "organisation",
        priceTolerancePct: "defaut",
        requireCustomerRef: "defaut",
      },
    });
    expect(
      resolvePurchaseControl(org, { riseThresholdPct: "7.5", riseWindowDays: null, receptionTolerancePct: "0" }).origin,
    ).toEqual({
      riseThresholdPct: "etablissement",
      riseWindowDays: "cahier_des_charges",
      receptionTolerancePct: "etablissement",
      priceTolerancePct: "defaut",
      requireCustomerRef: "defaut",
    });
    expect(fmtThreshold("20")).toBe("20");
    expect(fmtThreshold("7.50")).toBe("7,5");
  });

  it("statuts d'aperçu de mercuriale au seuil donné", () => {
    expect(priceRiseStatus("8", "10", priceChangePct("8", "10"), "20")).toBe("hausse_forte");
    expect(priceRiseStatus("1", "1.05", priceChangePct("1", "1.05"), "20")).toBe("hausse");
    expect(priceRiseStatus("1", "1.05", priceChangePct("1", "1.05"), "5")).toBe("hausse"); // 5 % n'est pas > 5 %
    expect(priceRiseStatus("1", "1.06", priceChangePct("1", "1.06"), "5")).toBe("hausse_forte");
    expect(priceRiseStatus("1", "0.9", priceChangePct("1", "0.9"), "5")).toBe("baisse");
    expect(priceRiseStatus(null, "1", null, "5")).toBe("nouveau");
  });

  it("mesure sur la fenêtre : P0 au début (sinon premier prix de la fenêtre), alerte si P1 dans la fenêtre", () => {
    const m = measureRise({
      reference: { price: "20", date: "2026-08-01", source: "facture" },
      current: { price: "26", date: "2026-11-20", source: "facture" },
      windowStart: "2026-08-30",
    });
    expect(m.pct!.toString()).toBe("30");
    expect(isRiseAlert(m, "5")).toBe(true);
    expect(m.referenceInsideWindow).toBe(false);
    const inside = measureRise({
      reference: null,
      firstInWindow: { price: "0.30", date: "2026-11-01", source: "facture" },
      current: { price: "0.45", date: "2026-11-25", source: "catalogue" },
      windowStart: "2026-08-30",
    });
    expect(inside.pct!.toString()).toBe("50");
    expect(inside.method).toMatch(/premier prix connu dans la fenêtre/);
    // C03-037 : créé à 3,33 puis livré à 3,60 le même jour, l'ordre est inconnu : jamais une fausse baisse de 7,5 %.
    const sameDay = (price: string) =>
      measureRise({
        reference: null,
        firstInWindow: { price: "3.60", date: "2026-11-25", source: "reception" },
        current: { price, date: "2026-11-25", source: "catalogue" },
        windowStart: "2026-08-30",
      });
    expect(sameDay("3.33").pct).toBeNull();
    expect(sameDay("3.33").method).toMatch(/deux prix du même jour/);
    expect(sameDay("3.6").pct!.toString()).toBe("0");
    // C03-235 : un seul prix connu, comparé à lui-même, n'est pas une stabilité.
    const only = { price: "5", date: "2026-11-24", source: "facture" as const };
    const single = measureRise({ reference: null, firstInWindow: only, current: only, windowStart: "2026-08-30" });
    expect(single.pct).toBeNull();
    expect(single.method).toMatch(/un seul prix connu/);
    const old = measureRise({
      reference: { price: "10", date: "2026-01-01", source: "facture" },
      current: { price: "20", date: "2026-05-01", source: "facture" },
      windowStart: "2026-08-30",
    });
    expect(isRiseAlert(old, "5")).toBe(false); // P1 hors fenêtre
  });
});

describe("Impact annuel d'une hausse (FIN-PURCH-005)", () => {
  const base = { unit: "kg", today: "2026-11-28", isDemo: false, computedAt: "2026-11-28T00:00:00.000Z" };
  it("(26 − 20) × 10 = 60,00 €, estimation, à volume constant", () => {
    const f = annualRiseImpact({
      ...base,
      reference: "20",
      current: "26",
      quantity12m: "10",
      firstPurchaseDate: "2025-01-01",
    });
    expect(f.value).toBe("60.00");
    expect(f.status).toBe("estimated");
    expect(f.validation).toBe("not_validated");
    expect(f.reliability).toBe("high");
    expect(f.unit).toBe("EUR");
    expect(f.formula).toMatch(/\(26 − 20\) € HT × 10 kg/);
    expect(f.warnings.join(" ")).toMatch(/pas un résultat comptable/);
    expect(f.period).toEqual({ from: "2025-11-29", to: "2026-11-28" });
  });
  it("moins de 12 mois d'historique : fiabilité moyenne et avertissement", () => {
    const f = annualRiseImpact({
      ...base,
      reference: "20",
      current: "26",
      quantity12m: "10",
      firstPurchaseDate: "2026-11-01",
    });
    expect(f.reliability).toBe("medium");
    expect(f.warnings[0]).toMatch(/moins de 12 mois/i);
  });
  it("Donnée manquante : quantité nulle, baisse, hausse inconnue", () => {
    expect(
      annualRiseImpact({ ...base, reference: "20", current: "26", quantity12m: "0", firstPurchaseDate: null }),
    ).toMatchObject({ value: null, status: "missing", reliability: "none" });
    const down = annualRiseImpact({
      ...base,
      reference: "26",
      current: "20",
      quantity12m: "10",
      firstPurchaseDate: null,
    });
    expect(down.value).toBeNull();
    expect(down.warnings[0]).toMatch(/pas de hausse/i);
    expect(
      annualRiseImpact({ ...base, reference: null, current: "20", quantity12m: "10", firstPurchaseDate: null }).value,
    ).toBeNull();
    expect(
      annualRiseImpact({ ...base, reference: "0", current: "20", quantity12m: "10", firstPurchaseDate: null }).value,
    ).toBeNull();
  });
});
