import { describe, expect, it } from "vitest";
import { D, Money } from "@/lib/finance";
import { parseGrowthPct, targetsFromBase, type BudgetBase } from "@/lib/finance/budget-growth";
import { objectivesFromTarget } from "@/lib/finance/planning-objectives";
import { recipeRiseImpact } from "@/lib/finance/price-rise-impact";
import { versionSegments } from "@/lib/finance/recipe-versions";
import { turnover } from "@/lib/finance/theoretical-stock";
import { expiredBurstPhoto, photoTakenAt, usableBurstPhotos } from "@/lib/haccp/burst-photos";
import { mergeHubStatuses, type HubStatus, type HubTone } from "@/lib/haccp/hub";
import { cleaningDueBy, effectiveDueBy } from "@/lib/haccp/now";
import { plageImpossible } from "@/lib/haccp/plage-equipement";
import { STRENGTH_RANK, strengthOfTitle } from "@/lib/haccp/recalls";
import {
  DRAFT_MAX_AGE_MS,
  readReceptionDraft,
  writeReceptionDraft,
  type ReceptionDraft,
} from "@/lib/haccp/reception-draft";
import { budgetGauge, needsApproval } from "@/lib/purchasing/cost-centers";
import { topProducts, type ReceivedLine } from "@/lib/purchasing/dashboard";
import { expressLine } from "@/lib/purchasing/express-count";
import { readFileUnit } from "@/lib/purchasing/file-unit";
import { guessVat } from "@/lib/purchasing/import-vat";
import { itemNeed } from "@/lib/purchasing/order-day";
import { productVatField } from "@/lib/purchasing/product-vat-field";
import { stockCsv } from "@/lib/purchasing/stock-export";
import { groupByFamily } from "@/lib/purchasing/supplier-families";
import { lireGs1 } from "@/lib/stock/gs1";

/** Saisies, HACCP et achats, à chaque limite. Données fictives, attendus calculés à la main. */
const m = (v: string) => Money.of(v);

describe("appareils et tâches HACCP", () => {
  it("seule une faute de frappe est arrêtée", () => {
    expect(plageImpossible("congelateur", null, "0")).toBeNull();
    expect(plageImpossible("congelateur", null, "0.5")).toContain("Maximum de 0,5 °C pour un froid négatif");
    expect(plageImpossible("vitrine", null, "20")).toBeNull();
    expect(plageImpossible("vitrine", null, "20.50")).toContain("Maximum de 20,5 °C pour un appareil froid");
    expect(plageImpossible("saladette", "0", null)).toContain("Indiquez la température maximale");
    expect(plageImpossible("maintien_chaud", "30", null)).toBeNull();
    expect(plageImpossible("maintien_chaud", "29", null)).toContain("Minimum de 29 °C");
    expect(plageImpossible("maintien_chaud", null, null)).toContain("Indiquez la température minimale");
    expect(plageImpossible("autre", null, null)).toBeNull();
  });

  it("heure limite : écrite, sinon devinée d'après le nom, et le passage du soir à la fermeture", () => {
    expect(effectiveDueBy("09:15", "Fermeture")).toBe("09:15");
    expect(effectiveDueBy(null, "Mise en place")).toBe("11:00");
    expect(effectiveDueBy(null, "Plonge du soir")).toBe("23:30");
    expect(effectiveDueBy("25:00", "Hotte", "16:30")).toBe("16:30");
    expect(effectiveDueBy(null, "Hotte", "x")).toBe("15:00");
    const soir = (dueBy: string | null) => cleaningDueBy({ dueBy, name: "Hotte", evening: true });
    expect([soir("15:00"), soir("18:00"), soir("18:01"), soir(null)]).toEqual(["23:30", "23:30", "18:01", "23:30"]);
    expect(cleaningDueBy({ dueBy: "15:00", name: "Hotte", evening: false })).toBe("15:00");
  });

  it("photos en rafale : trois heures, à la seconde près", () => {
    const now = new Date("2026-12-10T12:00:00Z"),
      t = now.getTime();
    expect(photoTakenAt("60000", now)?.toISOString()).toBe("2026-12-10T11:59:00.000Z");
    expect(photoTakenAt("59999", now)).toBeUndefined();
    expect(photoTakenAt("43200000", now)?.toISOString()).toBe("2026-12-10T00:00:00.000Z");
    expect(photoTakenAt("43200001", now)).toBeUndefined();
    expect(photoTakenAt(60_000, now)).toBeUndefined();
    const h = 3_600_000;
    expect([3 * h, 3 * h + 1, -60_000, -60_001].map((age) => expiredBurstPhoto({ at: t - age }, t))).toEqual([
      false,
      true,
      false,
      true,
    ]);
    const photo = (cle: string, at: number, establishmentId = "a", contenu = "x") => ({
      cle,
      at,
      establishmentId,
      blob: new Blob([contenu]),
    });
    const gardees = usableBurstPhotos(
      [photo("b", t - 1), photo("a", t - 2), photo("vide", t, "a", ""), photo("ailleurs", t, "b")],
      "a",
      t,
    );
    expect(gardees.map((p) => p.cle)).toEqual(["a", "b"]);
  });

  it("brouillon de réception : trois heures, et une minute d'avance d'horloge", () => {
    const vide = { neg: false, digits: "" };
    const d: ReceptionDraft = {
      supplier: "",
      newSupplier: "Maison Exemple",
      deliveryNote: "",
      goods: ["frais"],
      declared: null,
      problem: "",
      correctiveAction: "",
      decision: "",
      comment: "",
      temps: { frais: vide, surgele: vide, autres: vide },
      extras: [],
      photo: false,
    };
    const at = 1_800_000_000_000,
      raw = writeReceptionDraft(d, at);
    expect(readReceptionDraft(raw, at + DRAFT_MAX_AGE_MS)).toEqual({ at, draft: d });
    expect(readReceptionDraft(raw, at + DRAFT_MAX_AGE_MS + 1)).toBeNull();
    expect(readReceptionDraft(raw, at - 60_000)?.at).toBe(at);
    expect(readReceptionDraft(raw, at - 60_001)).toBeNull();
    const casse = (x: object) => readReceptionDraft(JSON.stringify({ v: 1, at, d: { ...d, ...x } }), at);
    expect(casse({ goods: ["frais", "inconnu"] })).toBeNull();
    expect(casse({ temps: { ...d.temps, surgele: { neg: 1, digits: "" } } })).toBeNull();
    expect(casse({ extras: [{ t: vide, label: "Saumon", category: "poisson", key: "1" }] })).toBeNull();
    expect(readReceptionDraft(JSON.stringify({ v: 2, at, d }), at)).toBeNull();
  });

  it("plusieurs restaurants : l'état le plus grave l'emporte, dans l'ordre", () => {
    const st = (tone: HubTone): HubStatus => ({ tone, label: tone });
    const de = (a: HubTone, b: HubTone) =>
      mergeHubStatuses([
        { id: "1", name: "Un", statuses: { "/x": st(a) } },
        { id: "2", name: "Deux", statuses: { "/x": st(b) } },
        { id: "3", name: "Trois", statuses: null },
      ]);
    expect(de("warning", "danger").statuses["/x"]).toEqual({ tone: "danger", label: "danger · Deux", at: "2" });
    expect(de("neutral", "warning").statuses["/x"]).toEqual({ tone: "warning", label: "warning · Deux", at: "2" });
    expect(de("success", "neutral").statuses["/x"]).toEqual({ tone: "neutral", label: "neutral · Deux", at: "2" });
    expect(de("danger", "danger").statuses["/x"]).toEqual({ tone: "danger", label: "danger · 2 sites", at: "1" });
    expect(de("success", "success")).toEqual({ statuses: { "/x": st("success") }, notEvaluated: ["Trois"] });
    const partiel = mergeHubStatuses([
      { id: "1", name: "Un", statuses: { "/x": st("success") } },
      { id: "2", name: "Deux", statuses: {} },
    ]);
    expect(partiel.statuses).toEqual({});
  });

  it("rappels : du plus sûr au moins sûr", () => {
    expect(STRENGTH_RANK).toEqual({ certain: 0, probable: 1, a_verifier: 2 });
    expect(strengthOfTitle("Rappel produit (à vérifier) : pâté")).toBe("a_verifier");
    expect(strengthOfTitle("Rappel produit (probablement concerné) : pâté")).toBe("probable");
    expect(strengthOfTitle("Rappel produit : pâté")).toBe("certain");
  });

  it("dates des étiquettes GS1 : jour 00 = dernier jour du mois, date impossible refusée", () => {
    const dlc = (v: string) => lireGs1(`(17)${v}(10)L1`)?.dlc;
    expect(dlc("260200")).toBe("2026-02-28");
    expect(dlc("261231")).toBe("2026-12-31");
    expect(dlc("260105")).toBe("2026-01-05");
    // Sans date lisible ni produit, un lot seul ne suffit pas.
    expect([dlc("260231"), dlc("261301"), dlc("260001"), dlc("26010")]).toEqual(Array(4).fill(undefined));
  });
});

describe("import et TVA des achats", () => {
  it("lit la contenance écrite dans une case", () => {
    const u = readFileUnit;
    expect(u("€/kg")).toEqual({ quantity: "1", unit: "kg" });
    expect(u("1 kg 500")).toEqual({ quantity: "1.5", unit: "kg" });
    expect(u("1/2 kg")).toEqual({ quantity: "0.5", unit: "kg" });
    // Un calibre, pas une contenance.
    expect(u("200 à 300 g")).toBeNull();
    expect(u("12/carton")).toEqual({ quantity: "1", unit: "carton", count: "12" });
    expect(u("Sac 25 kg")).toEqual({ quantity: "1", unit: "sac", each: { quantity: "25", unit: "kg" } });
    expect(u("Carton 2,5kg x 4")).toEqual({
      quantity: "1",
      unit: "carton",
      count: "4",
      each: { quantity: "2.5", unit: "kg" },
    });
    expect(u("Pack 24 canettes 33 cl")).toEqual({
      quantity: "1",
      unit: "pack",
      count: "24",
      each: { quantity: "33", unit: "cl" },
    });
    expect([u("0 kg"), u("carton 0 x 1 kg"), u("carton 6 x 0 kg"), u("sac 0 kg"), u("1 kg 2 kg"), u("")]).toEqual(
      Array(6).fill(null),
    );
  });

  it("devine la TVA d'achat d'après la famille puis le nom", () => {
    const tva = (name: string, x: object = {}) => guessVat({ name, ...x });
    expect(tva("Nougat tendre")).toBe("0.2000");
    expect(tva("Nougat glacé")).toBe("0.0550");
    expect(tva("Merlot 75 cl", { family: "Boissons" })).toBe("0.2000");
    expect(tva("Jus de pomme", { family: "Boissons" })).toBe("0.0550");
    expect(tva("Jus de pomme", { family: "Cave" })).toBe("0.0550");
    expect(tva("Zorglub", { category: "cleaning_maintenance" })).toBe("0.2000");
    expect(tva("Zorglub", { category: "food" })).toBeNull();
    expect(tva("Zorglub", { supplierFamily: "Légumes" })).toBe("0.0550");
  });

  it("champ TVA d'un produit : absent, vidé, ou un des quatre taux", () => {
    expect(productVatField.parse(undefined)).toBeUndefined();
    expect(productVatField.parse("")).toBeNull();
    expect(productVatField.parse("0.055")).toBe("0.0550");
    expect(productVatField.safeParse("0.07").success).toBe(false);
  });
});

describe("commandes et stock", () => {
  const base = {
    consumption: new D(10),
    stock: new D(3) as D | null,
    incoming: new D(4),
    incomingInTime: new D(1),
    minStock: new D(2),
    targetStock: new D(20),
    packSize: new D(6),
  };
  const need = (x: Partial<typeof base>) => {
    const n = itemNeed({ ...base, ...x });
    return [n.packs?.toFixed() ?? null, n.units?.toFixed() ?? null, n.basis, n.stockUnknown];
  };
  it("commande : la plus grande des deux bases, prévision ou stock cible", () => {
    // Prévision : 10 + 2 − 3 − 1 = 8. Cible : 20 − 3 − 4 = 13, soit 3 colis de 6.
    expect(need({})).toEqual(["3", "13", "stock_cible", false]);
    // Cible 12 : il ne manque que 5, la prévision (8) l'emporte, soit 2 colis.
    expect(need({ targetStock: new D(12) })).toEqual(["2", "8", "prevision", false]);
    // Stock inconnu : la cible ne sert pas, 10 + 2 − 0 − 1 = 11.
    expect(need({ stock: null })).toEqual(["2", "11", "prevision", true]);
    // Trop de stock : il manque −19 pour la prévision et −14 pour la cible, rien à commander.
    expect(need({ stock: new D(30) })).toEqual([null, "0", "stock_cible", false]);
    expect(need({ consumption: new D(0), targetStock: null as never })).toEqual([null, null, "aucune", false]);
  });

  it("jauge de budget : 999 % au plus, dépassée seulement au-delà", () => {
    const g = (b: string | null, spent: string, add = "0") => {
      const x = budgetGauge(b === null ? null : m(b), m(spent), m("0"), m(add));
      return [x.pct, x.state, x.left?.toFixed() ?? null];
    };
    expect(g("100", "50", "10")).toEqual([60, "ok", "40.00"]);
    expect(g("100", "100")).toEqual([100, "attention", "0.00"]);
    expect(g("100", "100.01")).toEqual([100, "depasse", "-0.01"]);
    expect(g("100", "998")).toEqual([998, "depasse", "-898.00"]);
    expect(g("100", "5000")).toEqual([999, "depasse", "-4900.00"]);
    expect(g("0", "5")).toEqual([null, "sans_budget", null]);
    expect([needsApproval(m("100"), m("60"), m("40")), needsApproval(m("100"), m("60"), m("40.01"))]).toEqual([
      false,
      true,
    ]);
    expect(needsApproval(m("0"), m("60"), m("40"))).toBe(false);
  });

  it("produits les plus chers : quantité inconnue si l'unité a changé", () => {
    const l = (x: Partial<ReceivedLine>): ReceivedLine => ({
      date: "2026-12-02",
      supplierId: "s",
      supplierName: "Maison Exemple",
      itemId: "i",
      itemName: "Bière",
      family: null,
      unit: "L",
      quantity: "2",
      lineHt: "10",
      ...x,
    });
    const p = { from: "2026-12-01", to: "2026-12-07" };
    const top = (xs: ReceivedLine[]) =>
      topProducts(xs, p).map((t) => [t.itemId, t.quantity?.toFixed() ?? null, t.ht.toFixed(), t.supplierNames.length]);
    expect(top([l({}), l({ quantity: "3", lineHt: "15" })])).toEqual([["i", "5", "25.00", 1]]);
    expect(top([l({ oldUnit: true }), l({})])).toEqual([["i", null, "20.00", 1]]);
    expect(top([l({}), l({ oldUnit: true, supplierName: "Autre" })])).toEqual([["i", null, "20.00", 2]]);
    expect(top([l({ date: "2026-12-08" }), l({ itemId: "j", lineHt: "0" })])).toEqual([]);
  });

  it("comptage express, rotation et familles", () => {
    const c = { itemId: "i", name: "Riz", unit: "kg", expected: "10", unitCost: "1.235", purchased: "0" };
    // 9 − 10 = −1 kg à 1,235 € : −1,24 €.
    const ligne = expressLine(c as never, "9") as unknown as Record<string, unknown>;
    expect([ligne.counted, String(ligne.gapValue)]).toEqual(["9", "-1.24"]);
    // Stock moyen (4 + 6) ÷ 2 = 5 ; 10 consommés : 2 rotations, soit 15 jours sur 30.
    const r = turnover("10", "4", "6", 30);
    expect([r.rotation?.toFixed(), r.daysOfStock?.toFixed()]).toEqual(["2", "15"]);
    const court = turnover("10", "4", "6", 1);
    expect(court.daysOfStock?.toFixed()).toBe("0.5");
    for (const x of [turnover("10", "4", "6", 0), turnover("0", "4", "6", 30), turnover("10", "0", "0", 30)])
      expect(x).toEqual({ rotation: null, daysOfStock: null });
    const f = groupByFamily([{ family: null }, { family: "Viandes" }, { family: " " }, { family: "Épicerie" }]);
    expect(f.map((x) => [x.family, x.rows.length])).toEqual([
      ["Épicerie", 1],
      ["Viandes", 1],
      ["Sans famille", 2],
    ]);
  });

  it("état du stock en fichier : une donnée absente est écrite, jamais zéro", () => {
    const item = {
      id: "i",
      supplierRef: "R1",
      name: "Riz",
      category: "zz",
      family: "Épicerie",
      storageZone: "Réserve",
      unit: "kg",
      defaultSupplierId: "s",
    };
    const row = {
      item,
      quantity: new D("4"),
      minStock: new D("2"),
      targetStock: new D("10"),
      toOrder: new D("6"),
      price: { price: "1.250000", source: "reception" },
      value: m("5"),
      lastMovement: "2026-12-02",
    };
    const lignes = (r: object, noms: ReadonlyMap<string, string> | null = new Map([["s", "Maison Exemple"]])) =>
      stockCsv([r as never], noms, new Map([["i", new D("1")]])).split("\r\n");
    const [tete, ligne] = lignes(row);
    expect(tete!.split(";")).toHaveLength(16);
    expect(ligne).toBe("R1;Riz;zz;Épicerie;Réserve;kg;4;2;10;1;5;1,25;réception;5,00;Maison Exemple;02/12/2026");
    const vide = lignes({ ...row, quantity: null, toOrder: null, price: null, value: null, lastMovement: null }, null);
    expect(vide[0]!.split(";")).toHaveLength(15);
    expect(vide[1]).toBe("R1;Riz;zz;Épicerie;Réserve;kg;Donnée manquante;2;10;1;;Donnée manquante;;Donnée manquante;");
  });
});

describe("objectifs et hausses", () => {
  it("évolution saisie : de −90 à +500 %", () => {
    expect(["-90", "-90,01", "500", "500,01", "+12,5 %", "0", "", "abc", null].map(parseGrowthPct)).toEqual([
      "-90.00",
      null,
      "500.00",
      null,
      "12.50",
      "0.00",
      null,
      null,
      null,
    ]);
  });

  it("budget : la base ramenée aux jours, puis augmentée", () => {
    const b: BudgetBase = {
      revenueHt: "30000",
      covers: "1000",
      chargesHt: "20000",
      food: "9000",
      beverage: null,
      payroll: "6000",
      days: 30,
    };
    const t = targetsFromBase(b, 15, "10");
    // CA 30 000 × 15/30 × 1,1 = 16 500 ; fixes 5 000 → 2 500 ; variables 15 000 → 8 250.
    expect([t.revenueHt, t.covers, t.chargesHt]).toEqual(["16500.00", 550, "10750.00"]);
    expect([t.foodCostPct, t.beverageCostPct, t.laborCostPct]).toEqual(["30.00", null, "20.00"]);
    // Nourriture rapportée au CA nourriture quand la caisse le donne : 9 000 ÷ 18 000.
    expect(targetsFromBase({ ...b, foodRevenueHt: "18000" }, 15, "10").foodCostPct).toBe("50.00");
    expect(targetsFromBase({ ...b, foodRevenueHt: "0" }, 15, "10").foodCostPct).toBe("30.00");
    expect(targetsFromBase({ ...b, days: 1 }, 1, "0").revenueHt).toBe("30000.00");
    expect(targetsFromBase({ ...b, revenueHt: "0" }, 15, "0")).toMatchObject({ revenueHt: null, foodCostPct: null });
    expect(targetsFromBase({ ...b, chargesHt: "10000" }, 30, "0").chargesHt).toBe("15000.00");
    for (const [jours, base] of [
      [0, 30],
      [15, 0],
      [1.5, 30],
    ])
      expect(() => targetsFromBase({ ...b, days: base! }, jours!, "0")).toThrow("Nombre de jours invalide");
  });

  it("objectifs déduits du CA visé", () => {
    // 15 000 × 30 % = 4 500 € ; à 20 €/h : 225 h, soit 66,67 € par heure.
    expect(objectivesFromTarget("15000", "30", "20")).toEqual({
      cost: "4500.00",
      hours: "225",
      productivity: "66.67",
    });
    expect(objectivesFromTarget("100", "100", "0")).toEqual({ cost: "100.00", hours: null, productivity: null });
    expect(objectivesFromTarget("100", "10", "20")).toEqual({ cost: "10.00", hours: null, productivity: null });
    expect(objectivesFromTarget("40", "50", "20")).toEqual({ cost: "20.00", hours: "1", productivity: "40.00" });
    expect([objectivesFromTarget("100", "100.01", null), objectivesFromTarget("0", "10", null)]).toEqual([null, null]);
  });

  it("hausse sur une fiche et découpe par version", () => {
    const c = (cost: string | null) =>
      ({ costPerPortion: cost && m(cost), marginPerPortionHt: null, foodCostPct: null }) as never;
    expect(recipeRiseImpact(c("2"), c("2.5"))?.extraPerPortion.toFixed()).toBe("0.50");
    expect([
      recipeRiseImpact(c(null), c("2")),
      recipeRiseImpact(c("2"), c(null)),
      recipeRiseImpact(c("2"), c("2")),
    ]).toEqual([null, null, null]);
    const v = (...d: (string | null)[]) => d.map((effectiveFrom) => ({ effectiveFrom }));
    expect(versionSegments(v("2026-12-10", null, "2026-12-01", "2026-12-31"), "2026-12-01", "2026-12-31")).toEqual([
      { from: "2026-12-01", to: "2026-12-09" },
      { from: "2026-12-10", to: "2026-12-30" },
      { from: "2026-12-31", to: "2026-12-31" },
    ]);
    expect(versionSegments(v(), "2026-12-05", "2026-12-05")).toHaveLength(1);
    expect(versionSegments(v(), "2026-12-05", "2026-12-04")).toEqual([]);
  });
});
