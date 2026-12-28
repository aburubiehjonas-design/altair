import { describe, expect, it } from "vitest";
import { parseOfxStatement } from "@/lib/bank/statement";
import { toDecimal, type Figure, type OperatingResult } from "@/lib/finance";
import { figureChange } from "@/lib/finance/compare";
import { simulate } from "@/lib/finance/forecast";
import { costOnSide, moneyCards } from "@/lib/finance/my-money";
import { cheaperSupplier } from "@/lib/finance/price-rise-impact";
import { priceRiseStatus } from "@/lib/finance/price-rise";
import { resolveServerLinks } from "@/lib/finance/server-productivity";
import { explodeRecipe } from "@/lib/finance/theoretical-stock";
import { addClosure, closureDaysBetween, openFromSettings } from "@/lib/haccp/opening";
import { roundRefusal } from "@/lib/haccp/round-check";
import { figureText, weekChange } from "@/lib/purchasing/establishment-ranking";
import { orderForDeliveryLabel, orderForDeliveryPairs } from "@/lib/purchasing/order-day";
import { orderVat } from "@/lib/purchasing/product-vat";
import { iconCandidates, siteDomainFromEmails } from "@/lib/purchasing/supplier-logo-fetch";
import { packageSchema } from "@/lib/purchasing/supplier-package";
import { receptionDoubt } from "@/lib/purchasing/typing-doubts";
import { countReview, unlikelyCounts } from "@/lib/stock/count-review";
import { chooseDayMinutes, type DayShift } from "@/lib/team/day-hours";
import { dpaeXmlCheck, type DpaeXmlInput } from "@/lib/team/dpae-xml";
import { shiftsWithoutBreak } from "@/lib/team/heures-legales";
import { countrySuggestions } from "@/lib/team/nationalities";
import { checkEmployeeWeek } from "@/lib/team/planning";
import { sortWatchItems, type WatchItem } from "@/lib/team/rh";
import { STARTER_SHIFTS, starterShiftHours } from "@/lib/team/starter-shifts";

/** Valeurs calculées à la main aux endroits qu'un tirage au hasard d'erreurs avait montrés sans essai (tour 162). Données fictives. */
const chiffre = (value: string | null, over: Partial<Figure> = {}): Figure =>
  ({
    key: "x",
    label: "Essai",
    value,
    unit: "EUR",
    status: value === null ? "missing" : "estimated",
    reliability: value === null ? "none" : "medium",
    formula: "f",
    warnings: [],
    ...over,
  }) as Figure;

describe("chiffres", () => {
  it("écart de durée arrondi à la minute", () => {
    const ecart = (a: string, b: string) =>
      figureChange(chiffre(a, { unit: "minutes" }), chiffre(b, { unit: "minutes" })).text;
    expect([ecart("125.4", "60"), ecart("59.6", "0"), ecart("0", "61")]).toEqual(["+1 h 05", "+1 h 00", "−1 h 01"]);
  });
  it("part du chiffre d'affaires : manquante si le montant manque, sinon statut du montant", () => {
    const cartes = moneyCards(
      {
        revenueHt: chiffre("1000"),
        grossMargin: chiffre("700"),
        costOfGoods: chiffre("300"),
        operatingResult: chiffre("100"),
        laborCostRatio: chiffre("30"),
        foodCostRatio: chiffre("20"),
        beverageCostRatio: chiffre(null),
        chargesByCategory: [{ category: "food", amountHt: "200" }],
      } as unknown as OperatingResult,
      { amountHt: null, unvalued: 0, lastAt: null } as Parameters<typeof moneyCards>[1],
    );
    const part = (k: string) => {
      const s = cartes.find((c) => c.key === k)!.share;
      return s && [s.value, s.status, s.reliability];
    };
    expect(part("food")).toEqual(["20.0", "estimated", "medium"]);
    expect(part("payroll")).toEqual([null, "missing", "none"]);
    expect(part("losses")).toEqual([null, "missing", "none"]);
    const r = {
      foodCostRatio: chiffre("20"),
      beverageCostRatio: chiffre("5"),
      chargesByCategory: [{ category: "food", amountHt: "200" }],
    } as unknown as OperatingResult;
    expect(costOnSide(r, { foodHt: "800", drinksHt: "200" }, "food").value).toBe("25.00");
    expect(costOnSide(r, { foodHt: "0", drinksHt: "200" }, "food").value).toBe("20");
    expect(costOnSide(r, { foodHt: "800", drinksHt: "200" }, "beverage").value).toBe("5");
  });
  it("seuil inatteignable dit seulement quand il l'est", () => {
    const avertis = (levers: Parameters<typeof simulate>[1], revenueHt: string | null = "1000") =>
      simulate(
        {
          period: { from: "2026-06-01", to: "2026-06-30" },
          revenueHt,
          covers: null,
          revenueStatus: revenueHt === null ? "missing" : "real_validated",
          chargesByCategory: [
            { category: "food", amountHt: "300" },
            { category: "rent", amountHt: "200" },
          ],
          lastSyncAt: null,
          isDemo: false,
        },
        levers,
      )
        .lines.find((l) => l.key === "break_even")!
        .simulated.warnings.filter((w) => w.startsWith("Seuil inatteignable"));
    expect(avertis({ foodCostPct: "100" })).toEqual([
      "Seuil inatteignable : les coûts variables simulés dépassent le CA.",
    ]);
    expect(avertis({ foodCostPct: "30" })).toEqual([]);
    expect(avertis({ foodCostPct: "100" }, null)).toEqual([]);
  });
  it("prix en hausse, en baisse ou identique", () => {
    expect(["0.01", "0", "-0.01", "5", "5.01"].map((v) => priceRiseStatus("10", "10", toDecimal(v), "5"))).toEqual([
      "hausse",
      "identique",
      "baisse",
      "hausse",
      "hausse_forte",
    ]);
    expect([
      priceRiseStatus(null, "10", null, "5"),
      priceRiseStatus("0", "0", null, "5"),
      priceRiseStatus("0", "1", null, "5"),
    ]).toEqual(["nouveau", "identique", "hausse"]);
  });
  it("fournisseur moins cher : ni le même, ni au même prix, ni sans prix connu", () => {
    const offre = (supplierId: string, supplierName: string, n: string | null, excluded = false) => ({
      supplierId,
      supplierName,
      normalized: n === null ? null : toDecimal(n),
      excluded,
    });
    const cherche = (normalized: string | null, ...offers: ReturnType<typeof offre>[]) => {
      const b = cheaperSupplier(offers, { supplierId: "a", supplierName: "Alpha", normalized });
      return b && [b.supplierId, b.gapPct.toFixed()];
    };
    expect(cherche("10", offre("b", "Bravo", "9"), offre("c", "Charlie", "8"), offre("d", "Delta", "8.5"))).toEqual([
      "c",
      "-20",
    ]);
    expect(cherche("10", offre("b", "Bravo", "10"), offre("c", "Charlie", null), offre("d", "Delta", "5", true))).toBe(
      null,
    );
    expect(cherche("10", offre("a", "Autre nom", "5"), offre("z", " ALPHA ", "5"))).toBeNull();
    expect([cherche("0", offre("b", "Bravo", "5")), cherche(null, offre("b", "Bravo", "5"))]).toEqual([null, null]);
  });
  it("serveur de caisse : aucun, un seul ou plusieurs salariés possibles", () => {
    const e = (id: string, firstName: string, lastName: string) => ({ id, establishmentId: "r", firstName, lastName });
    const equipe = [e("1", "Lucie", "Exemple"), e("2", "Paul", "Fictif"), e("3", "Paul", "Modele")];
    const lien = (label: string) =>
      resolveServerLinks([{ establishmentId: "r", label }], [], equipe).map((l) => [l.source, l.employeeId])[0];
    expect([lien("Lucie"), lien("Paul"), lien("Inconnu")]).toEqual([
      ["auto", "1"],
      ["ambiguous", null],
      ["none", null],
    ]);
  });
  it("sous-recette au poids : rendement et unité obligatoires", () => {
    const eclate = (yieldQuantity: string | null, yieldUnit: string | null) => {
      const ligne = (itemId: string | null, subRecipeId: string | null, quantity: string) => ({
        itemId,
        subRecipeId,
        quantity,
        unit: "kg",
      });
      const r = explodeRecipe(
        new Map([
          [
            "plat",
            { id: "plat", portions: "2", yieldQuantity: null, yieldUnit: null, lines: [ligne(null, "fond", "1")] },
          ],
          ["fond", { id: "fond", portions: "1", yieldQuantity, yieldUnit, lines: [ligne("os", null, "3")] }],
        ]),
        new Map([["os", { unit: "kg" }]]),
        "plat",
        "4",
      );
      return r.ok ? r.byItem.get("os")!.toFixed() : r.reason;
    };
    // 4 portions = 2 fois la recette, soit 2 kg de fond ; 3 kg d'os en donnent 2 kg : il en faut 3 kg.
    expect([eclate("2", "kg"), eclate(null, "kg"), eclate("2", null)]).toEqual(["3", "unit", "unit"]);
  });
});

describe("achats", () => {
  it("prix reçu exactement trois fois plus haut ou trois fois plus bas", () => {
    const doute = (orderedPrice: string, receivedPrice: string, received = "2") =>
      receptionDoubt([{ name: "Tomates", unit: "kg", ordered: "2", received, orderedPrice, receivedPrice }]) !== null;
    expect([doute("3", "9"), doute("3", "8.99"), doute("9", "3"), doute("9", "3.01")]).toEqual([
      true,
      false,
      true,
      false,
    ]);
    expect([doute("1", "1", "6"), doute("1", "1", "5.99"), doute("1", "9", "0")]).toEqual([true, false, false]);
    expect([doute("0", "9"), doute("9", "0")]).toEqual([false, false]);
  });
  it("commandes et livraisons : un jour de délai quand il n'est pas connu", () => {
    const r = (leadTimeDays: number | null, deliveryDays: number[]) => ({ deliveryDays, cutoff: null, leadTimeDays });
    expect(orderForDeliveryPairs(r(null, [1, 4]))).toEqual([
      { order: 7, delivery: 1 },
      { order: 3, delivery: 4 },
    ]);
    expect(orderForDeliveryPairs(r(-1, [2]))).toEqual([{ order: 2, delivery: 2 }]);
    expect(orderForDeliveryPairs(r(8, [2]))).toEqual([{ order: 1, delivery: 2 }]);
    expect(orderForDeliveryPairs(r(0, [])).map((p) => p.order)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(orderForDeliveryLabel(r(7, [2]))).toBe("mar. pour mar., commandé 7 jours avant");
    expect(orderForDeliveryLabel(r(6, [2]))).toBe("mer. pour mar.");
  });
  it("frais de livraison à 20 %, sauf nuls ou absents", () => {
    const tva = (fee: string | null) =>
      orderVat([{ lineHt: "100", vatRate: "0.055" }], fee).rates.map((r) => [r.rate, r.ht.toFixed(), r.vat.toFixed()]);
    const produits = ["0.0550", "100.00", "5.50"];
    expect([tva("10"), tva("0"), tva("0.00"), tva(null)]).toEqual([
      [produits, ["0.2000", "10.00", "2.00"]],
      [produits],
      [produits],
      [produits],
    ]);
  });
  it("résumé du lundi : évolution seulement entre deux montants comparables", () => {
    expect([
      weekChange(chiffre("112"), chiffre("100")),
      weekChange(chiffre("88"), chiffre("100")),
      weekChange(chiffre("100"), chiffre("100")),
      weekChange(chiffre("100.5"), chiffre("100")),
    ]).toEqual([
      " (+12 % sur une semaine)",
      " (−12 % sur une semaine)",
      " (0 % sur une semaine)",
      " (+1 % sur une semaine)",
    ]);
    expect([
      weekChange(chiffre("112"), chiffre("0")),
      weekChange(chiffre(null), chiffre("100")),
      weekChange(chiffre("112"), chiffre(null)),
      weekChange(chiffre("112"), chiffre("100", { formula: "autre" })),
    ]).toEqual(["", "", "", ""]);
    expect([
      figureText(null),
      figureText(chiffre(null)),
      figureText(chiffre("-31.2", { unit: "percent" })),
      figureText(chiffre("12", { unit: "count" })),
    ]).toEqual(["Donnée manquante", "Donnée manquante", "−31,2 %", "12"]);
  });
  it("inventaire : produits comptés trois fois trop, les plus éloignés d'abord", () => {
    const l = (name: string, total: string | null, theoretical: string | null) => ({
      name,
      unit: "kg",
      total: total === null ? null : toDecimal(total),
      theoretical,
    });
    expect(
      unlikelyCounts([
        l("A", "30", "10"),
        l("B", "29.9", "10"),
        l("C", "50", "10"),
        l("D", "5", "0"),
        l("E", "9", null),
      ]).map((x) => x.name),
    ).toEqual(["C", "A"]);
    const quatre = ["A", "B", "C", "D"].map((n) => l(n, "30", "10"));
    expect(countReview(quatre.slice(0, 3))).not.toContain("; et");
    expect(countReview(quatre)).toContain(" ; et 1 autre.");
    expect(countReview([...quatre, l("E", "30", "10")])).toContain(" ; et 2 autres.");
    expect(countReview([l("A", null, null)])).toContain("Un produit non compté n'aura plus");
    expect(countReview([l("A", null, null), l("B", null, null)])).toContain("2 produits non comptés");
  });
  it("logo d'un fournisseur : domaine le plus fréquent, icônes de la plus grande à la plus petite", () => {
    expect(
      siteDomainFromEmails([
        "a@gmail.com",
        "b@cave.example",
        " C@Mail.Cave.example ",
        "d@autre.example",
        "sans-arobase",
        "e@local",
      ]),
    ).toBe("cave.example");
    expect([siteDomainFromEmails([]), siteDomainFromEmails(["a@gmail.com"])]).toEqual([null, null]);
    const page = `<link rel="icon" sizes="32x32" href="/petit.png"><link rel="icon" href="/x.svg">
      <link rel="stylesheet" href="/s.png"><link rel="shortcut icon" sizes="192x192" href="/grand.png?a=1&amp;b=2">
      <link rel="icon" type="image/x-icon" href="/y.png"><link rel="icon">`;
    expect(iconCandidates(page, "https://cave.example/").slice(0, 2)).toEqual([
      "https://cave.example/grand.png?a=1&b=2",
      "https://cave.example/petit.png",
    ]);
  });
  it("paquet de fournisseurs : longueurs exactes acceptées, une de plus refusée", () => {
    const article = {
      key: "i1",
      name: "Vin",
      unit: "bouteille",
      category: "beverage",
      family: null,
      storageZone: null,
      packLabel: null,
      packSize: null,
      netQuantity: null,
      netUnit: null,
      vatRate: null,
      barcode: null,
      allergens: [],
      allergenTraces: [],
      openedShelfLifeDays: null,
      thawedShelfLifeDays: null,
      defaultSupplierKey: null,
      supplierRef: null,
    };
    const prix = {
      supplierKey: "s1",
      itemKey: "i1",
      supplierRef: null,
      label: null,
      priceHt: "12.5",
      contentQuantity: "6",
      contentUnit: "bouteille",
      priceDate: null,
      hidden: false,
      packLabel: null,
      orderPackSize: null,
    };
    const famille = { family: "Vins", position: null, icon: null, image: null };
    const lu = (o: object) =>
      packageSchema.safeParse({
        format: "altair-fournisseurs",
        version: 1,
        exportedAt: "2026-12-28",
        suppliers: [],
        items: [],
        offers: [],
        families: [],
        ...o,
      }).success;
    const s = (n: number) => "x".repeat(n);
    const bornes = (liste: string, modele: object, limites: Record<string, number>) => {
      for (const [champ, max] of Object.entries(limites)) {
        expect(lu({ [liste]: [{ ...modele, [champ]: s(max) }] }), `${champ} ${max}`).toBe(true);
        expect(lu({ [liste]: [{ ...modele, [champ]: s(max + 1) }] }), `${champ} ${max + 1}`).toBe(false);
      }
    };
    bornes("items", article, {
      key: 20,
      name: 200,
      unit: 20,
      category: 40,
      family: 80,
      storageZone: 80,
      packLabel: 60,
      barcode: 40,
      defaultSupplierKey: 20,
      supplierRef: 60,
    });
    bornes("offers", prix, {
      supplierKey: 20,
      itemKey: 20,
      supplierRef: 60,
      label: 120,
      contentUnit: 20,
      packLabel: 60,
    });
    bornes("families", famille, { family: 80, icon: 60 });
    const position = (n: number) => lu({ families: [{ ...famille, position: n }] });
    expect([position(-1), position(0), position(1000), position(1001)]).toEqual([false, true, true, false]);
    const jours = (n: number) => lu({ items: [{ ...article, openedShelfLifeDays: n, thawedShelfLifeDays: n }] });
    expect([jours(0), jours(1), jours(60), jours(61)]).toEqual([false, true, true, false]);
    const decimales = (priceHt: string, contentQuantity: string) =>
      lu({ offers: [{ ...prix, priceHt, contentQuantity }] });
    expect([decimales("1.123456", "1.1234"), decimales("1.1234567", "1"), decimales("1", "1.12345")]).toEqual([
      true,
      false,
      false,
    ]);
    expect([lu({ exportedAt: s(40) }), lu({ exportedAt: s(41) })]).toEqual([true, false]);
    expect([lu({ items: [{ ...article, allergens: Array(30).fill(s(40)) }] })]).toEqual([true]);
    expect([lu({ items: [{ ...article, allergens: Array(31).fill("a") }] })]).toEqual([false]);
    expect([lu({ items: [{ ...article, allergens: [s(41)] }] })]).toEqual([false]);
  });
});

describe("hygiène", () => {
  const conges = [{ from: "2026-08-03", to: "2026-08-05", label: null }];
  it("jours de fermeture entre deux dates, sauf un jour finalement ouvert", () => {
    const n = (o: Parameters<typeof closureDaysBetween>[0], a = "2026-08-01", b = "2026-08-10") =>
      closureDaysBetween(o, a, b);
    expect(n({ closures: conges })).toBe(3);
    expect(n({ closures: conges }, "2026-08-03", "2026-08-05")).toBe(1);
    expect(n({ closures: conges, openDays: ["2026-08-04"] })).toBe(2);
    expect([n({ closures: [] }), n(null)]).toEqual([0, 0]);
    expect([
      openFromSettings({ closed: [0], openDays: ["2026-08-04"], closures: conges }, "2026-08-04"),
      openFromSettings({ closed: [0], openOn: "2026-08-05", closures: conges }, "2026-08-05"),
      openFromSettings({ closed: [0], openDays: null, closures: conges }, "2026-08-04"),
      openFromSettings({ closed: null }, "2026-08-10"),
      openFromSettings({ closed: [0] }, "2026-08-10"),
      openFromSettings({ closed: [0] }, "2026-08-09"),
    ]).toEqual([true, true, false, null, false, true]);
  });
  it("fermeture ajoutée : 92 jours au plus, sans chevauchement d'un seul jour", () => {
    const ajout = (from: string, to: string) => () => addClosure(conges, { from, to, label: null });
    expect(ajout("2026-09-01", "2026-12-01")()).toHaveLength(2);
    expect(ajout("2026-09-01", "2026-12-02")).toThrow("Trois mois");
    expect(ajout("2026-08-05", "2026-08-06")).toThrow("chevauche");
    expect(ajout("2026-08-01", "2026-08-03")).toThrow("chevauche");
    expect(ajout("2026-08-06", "2026-08-06")()).toHaveLength(2);
    expect(ajout("2026-08-07", "2026-08-06")).toThrow("La fin doit suivre");
  });
  it("tournée : action demandée seulement hors de la plage", () => {
    const refus = (temperature: string, min: string | null, max: string | null, correctiveAction = "") =>
      roundRefusal(
        [{ equipmentId: "f", temperature, correctiveAction, comment: "", clientRef: "1" }],
        [{ id: "f", name: "Frigo", min, max }],
      )?.field ?? null;
    expect([refus("0", "0", "4"), refus("4", "0", "4"), refus("-0.1", "0", "4"), refus("4.1", "0", "4")]).toEqual([
      null,
      null,
      "a",
      "a",
    ]);
    expect([refus("-30", null, "4"), refus("30", "0", null)]).toEqual([null, null]);
    expect(refus("9", "0", "4", "Produits déplacés dans un autre frigo")).toBeNull();
    expect(refus("900", "0", "4")).toBe("t");
  });
});

describe("équipe", () => {
  const LUNDI = "2026-12-07";
  it("travailleur de nuit : la nuit va jusqu'à 7 h, 3 h comprises", () => {
    const nuit = (startTime: string, endTime: string) =>
      checkEmployeeWeek(
        "e",
        "Salle",
        LUNDI,
        [LUNDI, "2026-12-09"].map((date) => ({
          id: date,
          employeeId: "e",
          date,
          startTime,
          endTime,
          breakMinutes: 0,
          team: "Salle",
          position: null,
          meals: 0,
          status: "draft" as const,
          noShow: false,
        })) as unknown as Parameters<typeof checkEmployeeWeek>[3],
        [],
      ).some((w) => w.message.startsWith("Travailleur de nuit"));
    expect([nuit("04:00", "08:00"), nuit("04:01", "08:00"), nuit("21:00", "01:00"), nuit("21:00", "00:59")]).toEqual([
      true,
      false,
      true,
      false,
    ]);
  });
  const service = (o: Partial<DayShift> = {}): DayShift => ({
    startTime: "10:00",
    endTime: "16:00",
    breakMinutes: 0,
    actualStart: null,
    actualEnd: null,
    actualBreakMinutes: null,
    noShow: false,
    validatedAt: new Date("2026-12-07T20:00:00Z"),
    ...o,
  });
  it("services sans la pause légale", () => {
    const sans = (ne: string | null, ...s: Partial<DayShift>[]) =>
      shiftsWithoutBreak(ne, LUNDI, s.map(service), [], "validated");
    expect([
      sans(null, {}),
      sans(null, { endTime: "15:59" }),
      sans(null, { breakMinutes: 20 }),
      sans(null, { breakMinutes: 19 }),
      sans(null, { breakMinutes: 20, actualBreakMinutes: 0 }),
      sans(null, { noShow: true }),
      sans(null, { endTime: "12:00", actualEnd: "16:00" }),
      sans(null, {}, { startTime: "17:00", endTime: "23:00" }),
      // Collés, ils font un seul travail d'affilée : une seule pause manque.
      sans(null, {}, { startTime: "16:00", endTime: "22:00" }),
    ]).toEqual([1, 0, 0, 1, 1, 0, 1, 2, 1]);
    // Mineur : 30 minutes au-delà de 4 h 30.
    expect([
      sans("2010-01-01", { endTime: "14:30" }),
      sans("2010-01-01", { endTime: "14:31" }),
      sans("2010-01-01", { breakMinutes: 30 }),
      sans("2010-01-01", { breakMinutes: 29 }),
      sans("2008-12-07", { endTime: "14:31" }),
      sans("2008-12-08", { endTime: "14:31" }),
    ]).toEqual([0, 1, 0, 1, 0, 1]);
    expect(shiftsWithoutBreak(null, LUNDI, [service()], [], "planning")).toBe(0);
  });
  it("journée à moitié validée : heures réelles d'un côté, prévues de l'autre", () => {
    const choix = (shifts: DayShift[], opts: Parameters<typeof chooseDayMinutes>[2]) => {
      const { minutes, method, draftMinutes, partial } = chooseDayMinutes(shifts, [], opts);
      return [minutes, method, draftMinutes, partial];
    };
    const mixte = [
      service({ endTime: "12:00", actualEnd: "12:30" }),
      service({ startTime: "18:00", endTime: "21:00", validatedAt: null }),
    ];
    expect(choix(mixte, { plannedFallback: "any" })).toEqual([330, "planning", 0, true]);
    expect(choix(mixte, { plannedFallback: "published" })).toEqual([0, null, 300, true]);
    expect(choix(mixte, { plannedFallback: "published", published: true })).toEqual([330, "planning", 0, true]);
    expect(choix(mixte.slice(0, 1), { plannedFallback: "any" })).toEqual([150, "validated", 0, false]);
    expect(choix([], { plannedFallback: "any" })).toEqual([0, null, 0, false]);
  });
  it("horaires proposés à un compte neuf", () => {
    expect(STARTER_SHIFTS.map((s) => [s.name, starterShiftHours(s), s.meals])).toEqual([
      ["Midi", "10:00–15:00", 1],
      ["Soir", "18:00–23:30", 1],
      ["Coupure", "10:30–15:00 et 18:30–23:00", 2],
      ["Journée", "09:30–17:30 · pause 30 min", 1],
    ]);
  });
  it("à surveiller : rouge, orange, bleu, puis la date la plus proche, sans date en dernier", () => {
    const w = (key: string, severity: WatchItem["severity"], date?: string) => ({ key, severity, date }) as WatchItem;
    expect(
      sortWatchItems([
        w("bleu", "bleu", "2026-01-01"),
        w("orange", "orange", "2026-01-01"),
        w("rouge sans date", "rouge"),
        w("rouge tard", "rouge", "2027-02-01"),
        w("rouge tôt", "rouge", "2027-01-01"),
      ]).map((x) => x.key),
    ).toEqual(["rouge tôt", "rouge tard", "rouge sans date", "orange", "bleu"]);
  });
  it("pays proposés pendant la frappe", () => {
    const noms = (...a: Parameters<typeof countrySuggestions>) => countrySuggestions(...a).map(([c]) => c);
    expect(noms("", "country").slice(0, 2)).toEqual(["France", "Espagne"]);
    expect([noms("", "country").length, noms("", "country", 3).length]).toEqual([8, 3]);
    expect(noms("tuni", "country")).toEqual(["Tunisie"]);
    expect(noms("français", "country")).toEqual([]);
    expect(noms("français", "nationality")[0]).toBe("France");
    expect([noms("apatride", "country"), noms("apatride", "nationality")]).toEqual([[], ["Apatride"]]);
    const avecEsp = noms("e", "country", 300);
    expect(new Set(avecEsp).size).toBe(avecEsp.length);
    expect(avecEsp.indexOf("Tunisie")).toBeGreaterThan(avecEsp.indexOf("Espagne"));
  });
  it("déclaration d'embauche : essai de 0 à 999 jours, dates réelles", () => {
    const anomalies = (contract: Partial<DpaeXmlInput["contract"]>) =>
      dpaeXmlCheck(
        {
          employer: {
            siret: "12345678900007",
            legalName: "Exemple SAS",
            apeCode: "56.10A",
            urssafCode: "999",
            street: "1 rue de l'Exemple",
            postalCode: "75011",
            city: "Paris",
          },
          employee: {
            birthName: "Fictif",
            usualName: "Fictif",
            firstName: "Léa",
            gender: "F",
            nir: null,
            birthDate: "1995-03-01",
            birthPlace: "Lyon",
            birthDepartment: "69",
          },
          contract: {
            nature: "CDI",
            startDate: "2026-12-14",
            hireTime: "09:30",
            endDate: null,
            healthServiceCode: "123",
            trialDays: 60,
            ...contract,
          },
        },
        "2026-12-10",
      ).map((a) => a.field);
    expect([-1, 0, 999, 1000, null].map((trialDays) => anomalies({ trialDays }).includes("trialDays"))).toEqual([
      true,
      false,
      false,
      true,
      false,
    ]);
    const debut = (startDate: string) => anomalies({ startDate }).includes("startDate");
    expect(["2025-12-10", "2025-12-09", "2027-12-10", "2027-12-11", "2026-13-01", "14/12/2026", ""].map(debut)).toEqual(
      [false, true, false, true, true, true, true],
    );
    const fin = (endDate: string | null) => anomalies({ nature: "CDD", endDate }).includes("endDate");
    expect([fin("2026-12-14"), fin("2026-12-13"), fin(null)]).toEqual([false, true, true]);
  });
});

it("solde de la banque : lu dans un relevé, ignoré s'il est illisible", () => {
  const solde = (montant: string) =>
    parseOfxStatement(
      `OFXHEADER:100\n<OFX><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261202<TRNAMT>-5.00<FITID>1<NAME>Achat</STMTTRN><LEDGERBAL><BALAMT>${montant}<DTASOF>20261202</LEDGERBAL></OFX>`,
    ).closing;
  expect(solde("10.50")).toMatchObject({ date: "2026-12-02" });
  expect(Number(solde("10.50")!.balance)).toBe(10.5);
  expect([solde("illisible"), solde("")]).toEqual([null, null]);
});
