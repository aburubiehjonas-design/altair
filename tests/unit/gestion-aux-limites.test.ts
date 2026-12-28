import { describe, expect, it } from "vitest";
import { matchTransaction, vatPeriods, type InvoiceCandidate } from "@/lib/bank/cash-rules";
import { categorize, matchScore, occurrences } from "@/lib/bank/rules";
import { booksPayrollCharges, chargeRateFromBooks } from "@/lib/finance/books-payroll";
import { detectDoubleCounting } from "@/lib/finance/double-count";
import { convertToItemUnit, computeRecipeCost, conversionIssueMessage } from "@/lib/finance/stock";
import { expandRecurringExpense, type RecurringExpenseInput } from "@/lib/finance/recurrence";
import { bookedPayroll } from "@/lib/finance/rh-payroll";
import { profitDelta } from "@/lib/finance/profit";
import { computeSig, parseTrialBalanceLine } from "@/lib/finance/sig";
import { detectSubscriptions, subscriptionDueSoon, type Payment } from "@/lib/finance/subscriptions";
import { scoreSupplier } from "@/lib/finance/supplier-score";
import { addDays } from "@/lib/team/planning";

/** Tour 154 de l'audit 360° (chantier 12) : banque, abonnements, salaires du comptable et note fournisseur, juste à la limite. */
describe("rapprochement bancaire", () => {
  const facture = (over: Partial<InvoiceCandidate> = {}): InvoiceCandidate => ({
    ref: "f1",
    source: "pennylane_supplier",
    label: "Facture",
    number: null,
    amount: "100.00",
    date: "2026-11-02",
    dueDate: null,
    thirdParty: null,
    ...over,
  });
  const sortie = { amount: "-100.00", date: "2026-11-10", label: "VIR", category: null };
  it("facture datée au plus cinq jours après le paiement", () => {
    const trouve = (date: string) => matchTransaction(sortie, [facture({ date })], [], new Set())?.kind ?? null;
    expect([trouve("2026-11-15"), trouve("2026-11-16")]).toEqual(["invoice", null]);
  });
  it("échéance à trois jours près : sûr ; à quatre : probable", () => {
    const force = (dueDate: string) => matchTransaction(sortie, [facture({ dueDate })], [], new Set())?.confidence;
    expect([force("2026-11-13"), force("2026-11-07"), force("2026-11-14")]).toEqual(["sure", "sure", "probable"]);
  });

  const ventes = (date: string, over = {}) => [{ date, card: "100.00", cash: "100.00", ...over }];
  const remise = (date: string, over = {}, category = "ventes_cb") =>
    matchTransaction({ amount: "100.00", date, label: null, category, ...over }, [], ventes("2026-11-02"), new Set())
      ?.confidence ?? null;
  it("carte : versée un à quatre jours après ; espèces : jusqu'à sept jours", () => {
    expect(["2026-11-02", "2026-11-03", "2026-11-06", "2026-11-07"].map((d) => remise(d))).toEqual([
      null,
      "sure",
      "sure",
      null,
    ]);
    const especes = ["2026-11-01", "2026-11-02", "2026-11-09", "2026-11-10"];
    expect(especes.map((d) => remise(d, {}, "ventes_especes"))).toEqual([null, "sure", "sure", null]);
  });
  it("commission de carte : 3 % au plus, et jamais plus que la vente", () => {
    expect(["97.00", "96.99", "100.01"].map((amount) => remise("2026-11-03", { amount }))).toEqual([
      "probable",
      null,
      null,
    ]);
  });
  it("une rentrée qui n'est pas une vente, ou nulle, ne prend pas une journée de ventes", () => {
    expect(remise("2026-11-03", {}, "subvention")).toBeNull();
    const zero = { amount: "0.00", date: "2026-11-03", label: null, category: "ventes_cb" };
    expect(matchTransaction(zero, [], ventes("2026-11-02", { card: "0.00" }), new Set())).toBeNull();
  });
  it("TVA trimestrielle : trimestres civils", () => {
    expect(vatPeriods("quarterly", 20, "2026-11-01", "2027-01-31")).toEqual([
      { from: "2026-10-01", to: "2026-12-31", dueDate: "2027-01-20" },
    ]);
  });

  it("note de rapprochement selon l'écart avec l'échéance", () => {
    const note = (bookingDate: string) =>
      matchScore(
        { amount: "-100.00", bookingDate, label: "VIR" },
        { totalTtc: "100.00", kind: "invoice", invoiceDate: "2026-11-02", dueDate: null, supplier: "Zzyx" },
      );
    const ecarts = [-6, -5, 3, 4, 15, 16, 90, 91].map((n) => note(addDays("2026-11-02", n)));
    expect(ecarts).toEqual([0, 60, 70, 60, 60, 50, 50, 30]);
  });
  it("un mot de cinq lettres se reconnaît même collé à un autre", () => {
    const regle = [{ keyword: "loyer", direction: "out", category: "loyer" }];
    expect(categorize("PRLVLOYERSCI", "-900.00", regle)).toBe("loyer");
    expect(categorize("PRLVLOYERSCI", "900.00", regle)).toBeNull();
  });
  it("flux prévu : chaque semaine, jusqu'à la fin demandée ou celle du contrat", () => {
    const dates = (endDate: string | null) =>
      occurrences({ startDate: "2026-11-02", recurrence: "weekly", endDate }, "2026-11-02", "2026-11-20");
    expect(dates(null)).toEqual(["2026-11-02", "2026-11-09", "2026-11-16"]);
    expect(dates("2026-12-31")).toEqual(["2026-11-02", "2026-11-09", "2026-11-16"]);
    expect(dates("2026-11-09")).toEqual(["2026-11-02", "2026-11-09"]);
  });
});

describe("abonnements", () => {
  const paiement = (date: string, ht = "100.00"): Payment => ({
    key: "k",
    label: "Logiciel",
    date,
    ht,
    ttc: ht,
    source: "facture",
    establishmentId: "e",
  });
  const trouve = (paiements: Payment[], today = "2026-11-20") => detectSubscriptions(paiements, [], today);
  it("annuel : à partir de 350 jours d'écart", () => {
    const deux = (ecart: number) => trouve([paiement(addDays("2026-11-01", -ecart)), paiement("2026-11-01")]);
    expect([deux(350)[0]?.frequency, deux(349).length]).toEqual(["yearly", 0]);
  });
  it("20 % d'écart acceptés, pas un centime de plus ; un paiement à venir ne compte pas", () => {
    const mois = (dernier: string) => [paiement("2026-09-10"), paiement("2026-10-10"), paiement("2026-11-10", dernier)];
    expect([trouve(mois("120.00")).length, trouve(mois("120.01")).length]).toEqual([1, 0]);
    expect(trouve([...mois("100.00"), paiement("2026-12-10")])[0]?.lastDate).toBe("2026-11-10");
    expect(trouve(mois("100.00"), "2026-11-10")[0]?.lastDate).toBe("2026-11-10");
  });
  it("paiements irréguliers : pas un abonnement", () => {
    const dates = ["2026-05-10", "2026-06-10", "2026-07-10", "2026-07-20", "2026-08-30", "2026-11-02"];
    expect(trouve(dates.map((d) => paiement(d)))).toEqual([]);
  });
  const trimestriel = detectSubscriptions(
    [],
    [
      {
        id: "1",
        label: "Extincteurs",
        category: "maintenance",
        recurrence: "quarterly",
        amountHt: "90.00",
        amountTtc: "108.00",
        start: "2026-01-15",
        until: null,
        establishmentId: "e",
      },
    ],
    "2026-11-20",
  )[0]!;
  it("charge trimestrielle : dernière et prochaine échéances", () => {
    expect(trimestriel).toMatchObject({ lastDate: "2026-10-15", nextDate: "2027-01-15" });
  });
  it("« bientôt » : sept jours, jour même compris", () => {
    expect(
      ["2027-01-07", "2027-01-08", "2027-01-15", "2027-01-16"].map((d) => subscriptionDueSoon(trimestriel, d)),
    ).toEqual([false, true, true, false]);
  });
});

describe("salaires du comptable", () => {
  const mois = (wages: string, social: string) => ({ wages, social, total: "1000" });
  const taux = (social: string) => chargeRateFromBooks({ "2026-10": mois("1000", social) }, "2026-11-20").pct;
  it("coefficient gardé de 10 à 80 % compris, à deux décimales", () => {
    expect(["99.9", "100", "800", "800.1"].map(taux)).toEqual([null, "10.00", "80.00", null]);
    expect([taux("423.456"), taux("423.449")]).toEqual(["42.35", "42.34"]);
    expect(chargeRateFromBooks({ "2026-10": mois("1000", "50.126") }, "2026-11-20")).toMatchObject({
      reason: expect.stringContaining(" 5,01 %"),
    });
  });
  it("trois derniers mois finis seulement, un euro de charges compris", () => {
    const livres = {
      "2026-07": mois("1000", "800"),
      "2026-08": mois("1000", "200"),
      "2026-09": mois("1000", "300"),
      "2026-10": mois("1000", "400"),
      "2026-11": mois("1000", "800"),
    };
    expect(chargeRateFromBooks(livres, "2026-11-20")).toEqual({
      pct: "30.00",
      months: ["2026-08", "2026-09", "2026-10"],
    });
    expect(chargeRateFromBooks({ "2026-10": mois("2", "0.50") }, "2026-11-20").pct).toBe("25.00");
    expect(chargeRateFromBooks({ "2026-10": mois("", "400") }, "2026-11-20").pct).toBeNull();
  });
  it("un mois touché d'un seul jour compte, et une charge saisie d'un seul jour l'emporte", () => {
    const charges = (from: string, to: string, saisies: [string, string][] = []) =>
      booksPayrollCharges(
        [{ establishmentId: "e", month: "2026-10", payroll: mois("1000", "400") }],
        new Set(["e"]),
        { from, to },
        "2026-11-20",
        saisies.map(([periodStart, periodEnd]) => ({
          establishmentId: "e",
          periodStart,
          periodEnd,
          status: "real_validated" as const,
        })),
      ).length;
    expect([charges("2026-10-31", "2026-11-30"), charges("2026-11-01", "2026-11-30")]).toEqual([1, 0]);
    expect([charges("2026-09-01", "2026-10-01"), charges("2026-09-01", "2026-09-30")]).toEqual([1, 0]);
    const octobre = (saisie: [string, string]) => charges("2026-10-01", "2026-10-31", [saisie]);
    expect([octobre(["2026-10-31", "2026-11-30"]), octobre(["2026-09-01", "2026-10-01"])]).toEqual([0, 0]);
    expect([octobre(["2026-11-01", "2026-11-30"]), octobre(["2026-09-01", "2026-09-30"])]).toEqual([1, 1]);
  });
});

describe("note d'un fournisseur", () => {
  const recue = { status: "received", expectedDate: "2026-11-02", receivedDate: "2026-11-02" };
  const note = (over: Partial<Parameters<typeof scoreSupplier>[0]>) =>
    scoreSupplier({
      orders: [],
      lines: [],
      prices: [],
      disputes: 0,
      today: "2026-11-20",
      tolerancePct: "5",
      riseThresholdPct: "3",
      ...over,
    });
  it("une commande attendue aujourd'hui n'est pas encore en retard", () => {
    const attendue = (expectedDate: string) =>
      note({ orders: [{ status: "sent", expectedDate, receivedDate: null }] }).criteria.punctuality.total;
    expect([attendue("2026-11-19"), attendue("2026-11-20")]).toEqual([1, 0]);
  });
  it("seules les commandes vraiment reçues comptent, et cinq rendent la note fiable", () => {
    expect(note({ orders: [{ ...recue, receivedDate: null }] }).receivedOrders).toBe(0);
    expect([4, 5].map((n) => note({ orders: Array(n).fill(recue) }).reliability)).toEqual(["low", "high"]);
  });
  it("tolérance de livraison de 5 % : 95 sur 100 est conforme, 94,9 non", () => {
    const conforme = (receivedQuantity: string) =>
      note({
        lines: [{ quantity: "100", receivedQuantity, unitPriceHt: "2", receivedUnitPriceHt: "2" }],
      }).criteria.conformity.good;
    expect([conforme("95"), conforme("94.9")]).toEqual([1, 0]);
  });
});

describe("résultat et balance", () => {
  const montant = (value: string | null) => ({ value }) as Parameters<typeof profitDelta>[0];
  const ecart = (a: string | null, b: string | null) => profitDelta(montant(a), montant(b));
  it("écart avec la période d'avant : en euros et en pour cent, depuis une perte aussi", () => {
    expect(ecart("150.00", "120.00")).toEqual({ amount: "30.00", pct: "25.0" });
    expect(ecart("50.00", "-100.00")).toEqual({ amount: "150.00", pct: "150.0" });
    expect(ecart("2.00", "3.00")).toEqual({ amount: "-1.00", pct: "-33.3" });
    expect([ecart("50.00", "0.00"), ecart(null, "1.00")]).toEqual([{ amount: "50.00", pct: null }, null]);
  });
  it("numéro de compte reçu en nombre, et soldes au centime", () => {
    const compte = parseTrialBalanceLine({ number: 707000, debits: "0", credits: "10.125" })!;
    expect(compte.number).toBe("707000");
    expect(computeSig([compte]).chiffreAffaires).toBe("10.13");
  });
});

describe("charges et factures en double", () => {
  const charge = (id = "c1") => ({
    id,
    establishmentId: "e",
    category: "food" as const,
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    amountHt: "300.00",
    status: "real_validated" as const,
    supplier: "Primeur",
    decision: null,
  });
  const achat = (date: string, invoiceId = "f1") => ({
    invoiceId,
    establishmentId: "e",
    category: "food" as const,
    date,
    amountHt: "300.00",
    supplier: "PRIMEUR",
    status: "real_validated" as const,
  });
  const novembre = { from: "2026-11-01", to: "2026-11-30" };
  it("facture du premier ou du dernier jour de la charge : comptée une seule fois ; la veille : non", () => {
    const doubles = (date: string) => detectDoubleCounting([charge()], [achat(date)], novembre).flags.length;
    expect(["2026-10-31", "2026-11-01", "2026-11-30", "2026-12-01"].map(doubles)).toEqual([0, 1, 1, 0]);
  });
  it("deux échéances de la même charge : une seule alerte, au montant des deux", () => {
    const { flags, kept } = detectDoubleCounting([charge(), charge()], [achat("2026-11-05")], novembre);
    expect(kept).toEqual([]);
    expect(flags).toMatchObject([{ amountHt: "600.0000", confidence: "certain", invoiceIds: ["f1"] }]);
  });
});

describe("conversion d'unités", () => {
  const cl = { quantity: "75", unit: "cl" as const };
  it("4 cl d'une bouteille de 75 cl ; un poids n'est jamais converti en volume", () => {
    expect(convertToItemUnit("4", "cl", "bouteille", cl).times(75).toDecimalPlaces(10).toString()).toBe("4");
    expect(() => convertToItemUnit("4", "g", "L")).toThrow("Unités incompatibles : g → L");
    expect(() => convertToItemUnit("4", "g", "bouteille", cl)).toThrow("Unités incompatibles : g → bouteille");
  });
  it("chaque impossibilité a sa phrase", () => {
    const phrase = (i: Parameters<typeof conversionIssueMessage>[0]) => conversionIssueMessage(i, "Huile", "L", "g");
    expect(phrase("density")).toContain("sans densité connue");
    expect(phrase("content")).toContain("indiquez sa contenance");
    expect(phrase("unit")).toContain("unité g impossible");
  });
  it("fiche : coût, pourcentage et coefficient", () => {
    const ligne = { quantity: "15", unit: "cl", itemUnit: "bouteille", unitPriceHt: "10", itemContent: cl };
    const r = computeRecipeCost([ligne], "1", "11.00", "0.10");
    expect([r.totalCost?.toFixed(), r.foodCostPct?.toString(), r.coefficient?.toString()]).toEqual(["2.00", "20", "5"]);
  });
});

describe("charges qui reviennent", () => {
  const loyer: RecurringExpenseInput = {
    id: "l",
    establishmentId: "e",
    category: "rent",
    periodStart: "2026-01-31",
    periodEnd: "2026-02-27",
    amountHt: "3000.00",
    status: "real_validated",
    recurrence: "monthly",
    recurrenceUntil: null,
  };
  const debuts = (fin: string | null, from: string, to: string) =>
    expandRecurringExpense({ ...loyer, recurrenceUntil: fin }, { from, to }).map((e) => e.periodStart);
  it("ancrée au 31 : retombe au dernier jour des mois courts, puis revient au 31", () =>
    expect(debuts(null, "2026-01-01", "2026-04-30")).toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]));
  it("fenêtre du premier ou du dernier jour de l'échéance : comptée ; la veille : non", () => {
    expect(debuts(null, "2026-01-30", "2026-01-30")).toEqual([]);
    expect(debuts(null, "2026-01-31", "2026-01-31")).toEqual(["2026-01-31"]);
    expect(debuts(null, "2026-02-27", "2026-02-27")).toEqual(["2026-01-31"]);
  });
  it("fin le premier jour : un seul jour dû ; fin avant le début : refusée", () => {
    const [seule, ...reste] = expandRecurringExpense(
      { ...loyer, periodStart: "2026-06-01", recurrenceUntil: "2026-06-01" },
      { from: "2026-06-01", to: "2026-08-31" },
    );
    expect(reste).toEqual([]);
    expect(seule).toMatchObject({ periodStart: "2026-06-01", periodEnd: "2026-06-01", amountHt: "100" });
    expect(() => debuts("2026-01-30", "2026-01-01", "2026-12-31")).toThrow("précède la première échéance");
  });
});

describe("paie déclarée", () => {
  const juin = { from: "2026-06-01", to: "2026-06-30" };
  const paie = (...statuts: ("real_validated" | "provisional" | "estimated" | "forecast")[]) =>
    bookedPayroll(
      statuts.map((status) => ({ amountHt: "1000.00", periodStart: juin.from, periodEnd: juin.to, status })),
      juin,
      { computedAt: "2026-07-01T00:00:00Z", isDemo: false },
    );
  it("un seul montant provisoire ou estimé suffit : le total n'est plus présenté comme réel", () => {
    expect(paie("real_validated", "real_validated").status).toBe("real_validated");
    expect(paie("real_validated", "provisional")).toMatchObject({ status: "estimated", reliability: "low" });
    expect(paie("real_validated", "estimated")).toMatchObject({ status: "estimated", reliability: "low" });
    expect(paie("estimated", "forecast").status).toBe("forecast");
    expect(paie()).toMatchObject({ value: null, status: "missing", reliability: "none" });
  });
});
