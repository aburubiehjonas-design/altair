import { describe, expect, it } from "vitest";
import {
  computeOperatingResult,
  computePayrollEstimate,
  computePayrollTracking,
  computeSalesDetail,
  computeServerProductivity,
  resolveServerLinks,
  type DetailLineInput,
  Money,
  type ExpenseInput,
  type Figure,
  type PayrollDayInput,
  type SaleInput,
} from "@/lib/finance";
import {
  DEFAULT_CORPORATE_TAX,
  effectiveTaxRate,
  computeHourlyProfit,
  missingTaxRate,
  notSubjectTaxRate,
  profitLineFromResult,
  staffMinutesByHour,
  sumProfitLines,
} from "@/lib/finance/profit";
import { computeShiftCostStrip } from "@/lib/finance/shift-cost";

/**
 * Tout ce qu'un écran de chiffres dit : valeur, statut, fiabilité, formule, sources, pièces, avertissements. Les textes de
 * `textes/chiffres-*.txt` ont été relus et leurs montants refaits à la main (en commentaire ici). Un changement voulu : relancer
 * ce fichier avec « --update » (après son nom), puis relire la différence. Données fictives (tour 166).
 */
const estChiffre = (v: unknown): v is Figure =>
  typeof v === "object" && v !== null && "formula" in v && "reliability" in v && "value" in v;
/** Une valeur par ligne, une puce par texte : la différence se lit d'un coup d'œil. */
function dire(v: unknown, titre = "", marge = ""): string[] {
  if (estChiffre(v))
    return [
      `${marge}${titre} : ${v.label} = ${v.value ?? "Donnée manquante"} (${v.unit}, ${v.status}, ${v.reliability})`,
      `${marge}  = ${v.formula}`,
      ...[...v.sources.map((s) => `source ${s}`), ...v.evidence.map((s) => `pièce ${s}`), ...v.warnings].map(
        (s) => `${marge}  - ${s}`,
      ),
    ];
  if (v !== null && typeof v === "object" && !("toFixed" in v)) {
    const lignes = Object.entries(v).flatMap(([k, x]) => dire(x, k, `${marge}  `));
    return [`${marge}${titre}${lignes.length ? "" : " : rien"}`, ...lignes];
  }
  return [`${marge}${titre} : ${v !== null && typeof v === "object" ? String(v) : JSON.stringify(v)}`];
}
const texte = (v: object) =>
  `${Object.entries(v)
    .flatMap(([k, x]) => dire(x, k))
    .join("\n")}\n`;
const fichier = (nom: string) => `./textes/chiffres-${nom}.txt`;

const period = { from: "2026-11-01", to: "2026-11-10" };
const now = "2026-11-29T12:00:00.000Z";
const vente = (businessDate: string, amountHt: string, over: Partial<SaleInput> = {}): SaleInput => ({
  id: `v-${businessDate}-${amountHt}`,
  businessDate,
  amountHt,
  amountTtc: amountHt,
  covers: null,
  status: "real_unvalidated",
  batchId: "b1",
  ...over,
});
const charge = (
  id: string,
  category: ExpenseInput["category"],
  amountHt: string,
  over: Partial<ExpenseInput> = {},
): ExpenseInput => ({
  id,
  category,
  periodStart: period.from,
  periodEnd: period.to,
  amountHt,
  status: "real_unvalidated",
  ...over,
});
const jour = (date: string, minutes: number, over: Partial<PayrollDayInput> = {}): PayrollDayInput => ({
  establishmentId: "A",
  employeeId: "eva",
  date,
  minutes,
  method: "validated",
  rate: "12",
  rateMethod: "hourly",
  contractWeeklyMinutes: 35 * 60,
  ...over,
});
const estimer = (over: Partial<Parameters<typeof computePayrollEstimate>[0]> = {}) =>
  computePayrollEstimate({
    period,
    establishmentIds: ["A", "B"],
    days: [
      jour("2026-11-02", 420),
      jour("2026-11-03", 300, { method: "planning" }),
      jour("2026-11-04", 60, { employeeId: "leo", establishmentId: "B", rate: "20" }),
    ],
    versions: [
      { establishmentId: "A", effectiveFrom: "2026-01-01", employerChargePct: "40", sourceNote: null },
      { establishmentId: "A", effectiveFrom: "2026-11-03", employerChargePct: "50", sourceNote: "Cabinet (fictif)" },
    ],
    payrollCharges: [],
    notes: [],
    withDetail: true,
    isDemo: false,
    now,
    paidLeavePct: "0",
    ...over,
  });

describe("masse salariale estimée", () => {
  it("deux restaurants, dont un sans coefficient", async () => {
    // A : 7 h × 12 = 84 à 40 % = 117,60 ; 5 h × 12 = 60 à 50 % = 90 ; brut 144, chargé 207,60. B : 1 h × 20, sans coefficient.
    const e = estimer();
    expect([e.grossHt.value, e.loadedHt.value]).toEqual(["164.00", "207.60"]);
    await expect(texte(e)).toMatchFileSnapshot(fichier("masse-salariale"));
  });
  it("petites quantités : une minute, un centime", async () => {
    const e = estimer({
      establishmentIds: ["A"],
      days: [jour("2026-11-02", 1, { rate: "60" }), jour("2026-11-03", 1, { rate: null, rateMethod: null })],
      notes: [{ establishmentId: "A", draftMinutes: 1, pendingClock: 1, supersededMinutes: 1, unvaluedMeals: 1 }],
      bonuses: [
        { establishmentId: "A", employeeId: "eva", date: "2026-11-02", amountGross: "0.50", kind: "prime" },
        { establishmentId: "A", employeeId: "eva", date: "2026-11-02", amountGross: "0.50", kind: "repas" },
      ],
      paidLeavePct: "10",
    });
    // Brut : 1 min à 60 €/h = 1 + 0,50 de prime = 1,50, + 10 % = 1,65. Chargé : × 1,4 = 2,31, + 0,50 × 40 % = 2,51.
    expect([e.grossHt.value, e.loadedHt.value]).toEqual(["1.65", "2.51"]);
    await expect(texte(e)).toMatchFileSnapshot(fichier("masse-salariale-minute"));
  });
  it("salaires réservés : une seule personne valorisée, aucun montant montré", async () => {
    const e = estimer({ confidential: true });
    expect([e.grossHt.value, e.loadedHt.value]).toEqual([null, null]);
    await expect(texte(e)).toMatchFileSnapshot(fichier("masse-salariale-reservee"));
  });
});

const detail = (
  establishmentId: string,
  method: "purchases" | "stock_variation",
  over: object = {},
): NonNullable<Parameters<typeof computeOperatingResult>[0]["cogs"]>[number] => ({
  establishmentId,
  method,
  reason: method === "purchases" ? "Un seul inventaire validé : achats à la date de facture." : "Deux inventaires.",
  inventories: [],
  segments: [],
  fallbackCategories: [],
  reliability: method === "purchases" ? "low" : "medium",
  warnings: [],
  transferIds: [],
  ...over,
});
const resultat = (over: Partial<Parameters<typeof computeOperatingResult>[0]>) =>
  computeOperatingResult({ period, sales: [], expenses: [], lastSyncAt: null, isDemo: false, now, ...over });

describe("résultat opérationnel estimé", () => {
  it("deux restaurants, deux méthodes, toutes les origines de charges", async () => {
    const r = resultat({
      sales: [
        vente("2026-11-02", "1000.00", { amountTtc: "1100.00", covers: 40, lines: 3 }),
        vente("2026-11-03", "500.00", { amountTtc: "550.00", covers: 1, seatedTtc: "300.00", lines: 2 }),
        vente("2026-11-04", "200.00", { amountTtc: "220.00", lines: 4 }),
        vente("2026-11-01", "300.00", { fromBooks: true, batchId: "compta" }),
      ],
      expenses: [
        charge("conso:i1:i2:food", "food", "200.00", { source: "consumption", status: "estimated" }),
        charge("a1", "food", "100.00", { source: "purchase" }),
        charge("a2", "beverage", "50.00", { source: "purchase" }),
        charge("transfert:t1", "food", "-20.00", { source: "stock_transfer", status: "estimated" }),
        charge("masse:A:2026-11-02:2026-11-03", "payroll", "207.60", {
          source: "payroll_estimate",
          status: "estimated",
        }),
        charge("c1", "rent", "300.00", { periodStart: "2026-11-01", periodEnd: "2026-11-30" }),
        charge("c2", "energy", "40.00", { status: "forecast" }),
      ],
      cogs: [
        detail("A", "stock_variation", { transferIds: ["transfert:t2"], warnings: ["Écart de stock."] }),
        detail("B", "purchases", { fallbackCategories: [{ category: "beverage", reason: "Boissons non comptées" }] }),
      ],
      doubleCount: [
        {
          expenseId: "x1",
          establishmentId: "A",
          category: "food",
          confidence: "probable",
          invoiceIds: ["a1"],
          excluded: true,
          decision: null,
          amountHt: "90.00",
          reason: "Même montant",
        },
      ],
      payroll: estimer(),
      extraWarnings: ["Une facture Pennylane sans catégorie."],
      valuationLabel: "dernier prix",
    });
    // CA 2 000. Charges : 200 + 100 − 20 + 50 + 207,60 + 100 (10 jours sur 30 du loyer) + 40 = 677,60 ; résultat 1 322,40.
    // Ticket moyen : (1 100 + 300) ÷ 41 couverts = 34,15.
    expect([r.revenueHt.value, r.chargesHt.value, r.operatingResult.value, r.averageTicketTtc.value]).toEqual([
      "2000.00",
      "677.60",
      "1322.40",
      "34.15",
    ]);
    await expect(texte(r)).toMatchFileSnapshot(fichier("resultat-deux-restaurants"));
  });
  it("un seul restaurant : la phrase de sa méthode ; intérim acheté ; un couvert", async () => {
    const r = resultat({
      sales: [vente("2026-11-02", "100.00", { covers: 1 })],
      expenses: [charge("a1", "payroll", "30.00", { source: "purchase" }), charge("a2", "food", "20.00")],
      cogs: [detail("A", "purchases")],
    });
    expect([r.operatingResult.value, r.averageTicketTtc.value]).toEqual(["50.00", "100.00"]);
    await expect(texte(r)).toMatchFileSnapshot(fichier("resultat-un-restaurant"));
  });
  it("transferts internes seuls : ils s'annulent, aucune charge connue ; un transfert reçu du dehors reste", async () => {
    const transfert = (id: string, amountHt: string, category: ExpenseInput["category"] = "food") =>
      charge(id, category, amountHt, { source: "stock_transfer", status: "estimated" });
    const sales = [vente("2026-11-02", "100.00")];
    const interne = resultat({ sales, expenses: [transfert("t1", "20.00"), transfert("t1b", "-20.00")] });
    const melange = resultat({
      sales,
      expenses: [transfert("t1", "20.00"), transfert("t1b", "-20.00"), transfert("t2", "5.00", "beverage")],
    });
    expect([interne.costOfGoods.value, melange.costOfGoods.value]).toEqual([null, "5.00"]);
    await expect(texte({ interne, melange })).toMatchFileSnapshot(fichier("resultat-transferts"));
  });
});

describe("lignes de bénéfice", () => {
  const exercice = { from: "2026-01-01", to: "2026-11-10" };
  const mois = (ventes: string | null, achats: string, salaires: string | null) =>
    resultat({
      sales: ventes === null ? [] : [vente("2026-11-02", ventes)],
      expenses: [
        charge("a", "food", achats),
        ...(salaires === null ? [] : [charge("s", "payroll", salaires)]),
        charge("x", "insurance", "100.00"),
      ],
    });
  it("exercice couvert en partie, perte, taux inconnu, société sans IS, puis leur somme", async () => {
    // 36 500 € en 100 jours, ramenés à 365 : 133 225 € ; impôt 42 500 × 15 % + 90 725 × 25 % = 29 056,25, soit 21,81 %.
    const partiel = effectiveTaxRate(Money.of("36500"), 100, DEFAULT_CORPORATE_TAX, exercice, {
      from: "2026-08-03",
      to: "2026-11-10",
    });
    const arrete = effectiveTaxRate(Money.of("36500"), 100, { ...DEFAULT_CORPORATE_TAX, isDefault: false }, exercice, {
      from: "2026-01-01",
      to: "2026-04-10",
    });
    const lignes = {
      gain: profitLineFromResult(mois("1000.00", "250.00", "300.00"), partiel),
      perte: profitLineFromResult(mois("200.00", "250.00", null), arrete),
      sansVente: profitLineFromResult(mois(null, "250.00", "300.00"), arrete),
      sansTaux: profitLineFromResult(
        mois("1000.00", "250.00", "300.00"),
        missingTaxRate(DEFAULT_CORPORATE_TAX, exercice),
      ),
      sansIs: profitLineFromResult(
        mois("1000.00", "250.00", "300.00"),
        notSubjectTaxRate(DEFAULT_CORPORATE_TAX, exercice),
      ),
    };
    // Gain : 1 000 − 250 − 300 − 100 = 350, dont 21,81 % = 76,33 d'impôt. Perte : 200 − 250 − 100 = − 150, sans impôt.
    expect([lignes.gain, lignes.perte, lignes.sansTaux, lignes.sansIs].map((l) => l.profitAfterTax.value)).toEqual([
      "273.67",
      "-150.00",
      null,
      "350.00",
    ]);
    const somme = sumProfitLines([lignes.gain, lignes.perte, lignes.sansVente]);
    // 273,67 − 150 = 123,67 pour 1 200 de ventes : 10,31 %.
    expect([somme.profitAfterTax.value, somme.netMargin.value]).toEqual(["123.67", "10.31"]);
    await expect(texte({ ...lignes, somme })).toMatchFileSnapshot(fichier("lignes-de-benefice"));
  });
});

describe("détail à l'heure", () => {
  const journee = resultat({
    period: { from: "2026-11-02", to: "2026-11-02" },
    sales: [vente("2026-11-02", "1000.00")],
    expenses: [charge("a1", "food", "250.00"), charge("a2", "payroll", "300.00"), charge("a3", "rent", "100.00")].map(
      (e) => ({ ...e, periodStart: "2026-11-02", periodEnd: "2026-11-02" }),
    ),
  });
  const taux = effectiveTaxRate(Money.of("350"), 1, DEFAULT_CORPORATE_TAX);
  it("une heure sans présence, une heure sans vente, des ventes sans heure", async () => {
    const sales = Array<string | null>(24).fill(null);
    sales[23] = "600.00";
    const staff = staffMinutesByHour([{ start: "23:30", end: "00:15" }]);
    expect([staff[23], staff[0]]).toEqual([30, 15]);
    const h = computeHourlyProfit({
      date: "2026-11-02",
      day: profitLineFromResult(journee, taux),
      salesHtByHour: sales,
      untimedHt: "400.00",
      staffMinutes: staff,
      taxRatePct: "25",
    });
    // Horodaté : 600 sur 1 000, donc 60 % des charges. 23 h : 600 − 150 − 180 × 30/45 − 30 = 300. 0 h : − 60 − 30 = − 90.
    expect(h.rows.map((r) => [r.label, r.line.profitBeforeTax.value])).toEqual([
      ["23 h – 00 h", "300.00"],
      ["00 h – 01 h", "-90.00"],
    ]);
    // Sans heure : 400 − 100 − 120 − 40 = 140.
    expect(h.untimedRow?.profitBeforeTax.value).toBe("140.00");
    await expect(texte(h)).toMatchFileSnapshot(fichier("heures"));
  });
  it("aucune vente horodatée : les charges sur les heures de présence, au prorata", async () => {
    const h = computeHourlyProfit({
      date: "2026-11-02",
      day: profitLineFromResult(journee, taux),
      salesHtByHour: Array<null>(24).fill(null),
      untimedHt: "1000.00",
      staffMinutes: staffMinutesByHour([{ start: "12:00", end: "13:01" }]),
      taxRatePct: "25",
    });
    expect(h.rows.map((r) => [r.hour, r.line.payroll.value])).toEqual([
      [12, "295.08"],
      [13, "4.92"],
    ]);
    await expect(texte(h)).toMatchFileSnapshot(fichier("heures-sans-vente"));
  });
});

describe("coût des shifts d'une semaine", () => {
  it("temps partiel, heures en plus, ordre des shifts, budget", async () => {
    const shift = (employeeId: string, date: string, startTime: string, minutes: number) => ({
      id: `${employeeId}-${date}-${startTime}`,
      employeeId,
      date,
      startTime,
      minutes,
    });
    const days = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05"];
    const r = computeShiftCostStrip({
      days,
      shifts: [
        // Rangés à l'envers : la position dans la semaine doit se calculer dans l'ordre des jours et des heures.
        shift("eva", "2026-11-03", "18:00", 300),
        shift("eva", "2026-11-03", "09:00", 300),
        shift("eva", "2026-11-02", "09:00", 600),
        shift("leo", "2026-11-04", "09:00", 60),
        shift("sans", "2026-11-04", "09:00", 30),
        shift("eva", "2026-11-05", "09:00", 0),
      ],
      employees: [
        { id: "eva", rate: "12", weeklyMinutes: 1000, rateByDay: { "2026-11-02": "10" } },
        { id: "leo", rate: "15", weeklyMinutes: null, flatRate: true },
        { id: "sans", rate: null, weeklyMinutes: null },
      ],
      versions: [{ establishmentId: "A", effectiveFrom: "2026-01-01", employerChargePct: "40", sourceNote: null }],
      establishmentId: "A",
      budgets: new Map([
        ["2026-11-02", { value: "1000.00", source: "jour" as const }],
        ["2026-11-03", { value: "500.00", source: "jour" as const }],
        ["2026-11-04", { value: "0.00", source: "ferme" as const }],
        ["2026-11-05", { value: "0.50", source: "semaine" as const }],
      ]),
      minProductivity: "50",
      maxCostPct: "33",
      maxWeekMinutes: 1200,
      maxWeekCost: "400",
    });
    // Lundi 10 h × 10 = 100, × 1,4 = 140. Mardi : 400 min jusqu'à 1 000, 100 à +10 %, 100 à +25 %, à 12 €/h :
    // 80 + 22 + 25 = 127, × 1,4 = 177,80 (dont 65,80 en plus). Mercredi : 15 × 1,4 = 21.
    expect(r.days.map((d) => [d.cost, d.extraCost, d.extraMinutes])).toEqual([
      ["140.00", null, 0],
      ["177.80", "65.80", 200],
      ["21.00", null, 0],
      [null, null, 0],
    ]);
    expect(r.week.cost).toBe("338.80");
    await expect(texte(r)).toMatchFileSnapshot(fichier("shifts"));
  });
});

describe("suivi de la masse salariale", () => {
  const ligne = <T extends object>(employeeId: string, date: string, minutes: number, over: T) => ({
    establishmentId: "A",
    employeeId,
    team: employeeId === "leo" ? "Salle" : "Cuisine",
    position: employeeId === "leo" ? null : "Second",
    date,
    minutes,
    rate: "12",
    contractWeeklyMinutes: (35 * 60) as number | null,
    startTime: "09:00",
    ...over,
  });
  const base = (over: Partial<Parameters<typeof computePayrollTracking>[0]>) =>
    computePayrollTracking({
      period: { from: "2026-11-02", to: "2026-11-10" },
      today: "2026-11-05",
      planned: [],
      actual: [],
      versions: [{ establishmentId: "A", effectiveFrom: "2026-01-01", employerChargePct: "50", sourceNote: null }],
      salesByDay: new Map([
        ["2026-11-02", "1000.00"],
        ["2026-11-03", "500.00"],
      ]),
      threshold: { pct: "30", source: "parametre" },
      pendingClock: 0,
      paidLeavePct: "0",
      isDemo: false,
      now,
      ...over,
    });
  it("passé, aujourd'hui et à venir ; primes ; heures en plus ; heures sans taux", async () => {
    const publie = { published: true };
    const r = base({
      planned: [
        ligne("eva", "2026-11-02", 600, publie),
        ligne("eva", "2026-11-03", 600, publie),
        ligne("leo", "2026-11-03", 120, { ...publie, rate: "20" }),
        ligne("eva", "2026-11-05", 300, publie),
        ligne("leo", "2026-11-05", 60, { ...publie, rate: "20" }),
        ligne("eva", "2026-11-09", 600, { published: false }),
        ligne("dir", "2026-11-09", 1, { ...publie, rate: null }),
        ligne("eva", "2026-11-11", 600, publie),
        ligne("eva", "2026-11-10", 0, publie),
      ],
      actual: [
        // Dans le désordre : les heures en plus se comptent dans l'ordre de la semaine.
        ligne("eva", "2026-11-03", 900, { startTime: "12:00", method: "validated" as const }),
        ligne("eva", "2026-11-03", 300, { startTime: "08:00", method: "validated" as const, rate: "15" }),
        ligne("eva", "2026-11-02", 1080, { method: "clock" as const }),
        ligne("eva", "2026-11-05", 120, { method: "clock" as const }),
        ligne("eva", "2026-11-06", 600, { method: "clock" as const }),
      ],
      extras: [
        {
          establishmentId: "A",
          employeeId: "eva",
          team: "Cuisine",
          position: "Second",
          date: "2026-11-03",
          kind: "prime" as const,
          gross: "0.50",
        },
        {
          establishmentId: "A",
          employeeId: "eva",
          team: "Cuisine",
          position: "Second",
          date: "2026-11-09",
          kind: "prime" as const,
          gross: "100.00",
        },
        {
          establishmentId: "A",
          employeeId: "eva",
          team: "Cuisine",
          position: "Second",
          date: "2026-11-12",
          kind: "prime" as const,
          gross: "999.00",
        },
      ],
      pendingClock: 1,
    });
    // Prévu brut : 25 h + 10 h × 12 = 420, 3 h × 20 = 60, primes 100,50, soit 580,50. Réel : 18 h × 12 = 216 ; 5 h × 15 = 75 ;
    // 15 h : 12 h au taux normal, 3 h à +10 % = 144 + 39,60 ; 2 h, 1 h à +10 % et 1 h à +20 % = 13,20 + 14,40 ; prime 0,50 ; soit 502,70.
    expect([r.plannedGross.value, r.actualGross.value]).toEqual(["580.50", "502.70"]);
    // Chargé (× 1,5) : 754,05 de réel. Comparable : 25 h × 12 + 0,50 = 300,50 → 450,75. Écart 303,30.
    expect([r.actualLoaded.value, r.variance.value]).toEqual(["754.05", "303.30"]);
    await expect(texte(r)).toMatchFileSnapshot(fichier("suivi"));
  });
  it("une minute sans taux ou sans coefficient suffit à le dire ; ventes réservées", async () => {
    const r = base({
      actual: [
        ligne("eva", "2026-11-02", 1, { method: "validated" as const, rate: null }),
        ligne("leo", "2026-11-02", 1, { method: "validated" as const, establishmentId: "B" }),
      ],
      planned: [ligne("eva", "2026-11-03", 1, { published: false })],
      salesByDay: null,
    });
    expect(r.plannedGross.value).toBe("0.20");
    await expect(texte(r)).toMatchFileSnapshot(fichier("suivi-minute"));
  });
});

describe("ventes", () => {
  let n = 0;
  const ligne = (over: Partial<DetailLineInput>): DetailLineInput => ({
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
  const lignes = [
    ligne({
      soldTime: "23:30:00",
      serverName: "Eva M",
      tableLabel: "4",
      channel: "sur_place",
      product: "Plat",
      category: "Cuisine",
      quantity: "2.000",
      amountHt: "40.00",
      amountTtc: "44.00",
      covers: 1,
    }),
    ligne({ soldTime: "23:40:00", serverName: "Eva M", product: "Café", category: "Boissons", quantity: "1.000" }),
    ligne({
      ticketRef: "T2",
      soldTime: "00:10:00",
      serverName: "Eva",
      product: "Café",
      category: "Boissons",
      quantity: "1.000",
    }),
    ligne({
      ticketRef: "T3",
      businessDate: "2026-11-03",
      serverName: "Léo",
      product: "Vin",
      quantity: "0.500",
      discountTtc: "2.20",
    }),
    ligne({
      ticketRef: "T4",
      businessDate: "2026-11-03",
      serverName: "Inconnu",
      soldTime: "12:00:00",
      amountHt: "0.00",
      amountTtc: "0.00",
    }),
  ];
  const semaine = { from: "2026-11-02", to: "2026-11-08" };
  it("vues par serveur, heure, produit : valeurs et avertissements", async () => {
    const r = await computeSalesDetail({
      period: semaine,
      lines: lignes,
      lastSyncAt: null,
      isDemo: false,
      now,
      withServerDetail: true,
    });
    // 40 + 10 + 10 + 10 + 0 HT ; quatre tickets, 77 € TTC : 19,25 € le ticket. Un seul ticket a des couverts : 55 € pour 1.
    expect([r.kpis.revenueHt.value, r.kpis.averageTicketTtc.value, r.kpis.averageCoverTtc.value]).toEqual([
      "70.00",
      "19.25",
      "55.00",
    ]);
    const court = texte(r)
      .split("\n")
      .filter((l) => !/^ *(= |- (source|pièce) )/.test(l))
      // Le nom de la page à ouvrir peut changer : il n'est pas figé ici.
      .map((l) => l.replace(/ \(page « [^»]* »\)\.$/, "."));
    await expect(court.join("\n")).toMatchFileSnapshot(fichier("ventes"));
  });
  it("rythme par serveur : heures validées, planning, salarié sous deux noms, nom inconnu", async () => {
    const equipe = [
      { id: "eva", establishmentId: "E1", firstName: "Éva", lastName: "Martin" },
      { id: "leo", establishmentId: "E1", firstName: "Léo", lastName: "Petit" },
    ];
    const travail = (
      employeeId: string,
      date: string,
      minutes: number,
      method: "validated" | "clock" | "planning",
    ) => ({
      establishmentId: "E1",
      employeeId,
      date,
      minutes,
      method,
    });
    const r = computeServerProductivity({
      period: semaine,
      lines: lignes,
      links: resolveServerLinks(
        ["Eva M", "Eva", "Léo", "Inconnu"].map((label) => ({ establishmentId: "E1", label })),
        [],
        equipe,
      ),
      days: [
        travail("eva", "2026-11-02", 119, "validated"),
        travail("eva", "2026-11-02", 1, "planning"),
        travail("eva", "2026-11-04", 65, "planning"),
        travail("eva", "2026-11-09", 600, "planning"),
        travail("leo", "2026-11-03", 60, "planning"),
      ],
      lastSyncAt: null,
      isDemo: false,
      now,
    });
    // Eva, sous deux noms : 60 € en 2 h = 30 €/h. Léo : 10 € en 1 h.
    expect(r.map((x) => [x.serverLabel, x.rank, x.htPerHour.value])).toEqual([
      ["Eva M", 1, "30.00"],
      ["Eva", 2, "30.00"],
      ["Léo", 3, "10.00"],
      ["Inconnu", 0, null],
    ]);
    await expect(texte(r)).toMatchFileSnapshot(fichier("serveurs"));
  });
});
