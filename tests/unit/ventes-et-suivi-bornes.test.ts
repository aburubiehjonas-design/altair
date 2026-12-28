import { describe, expect, it } from "vitest";
import { matchTransaction, type InvoiceCandidate } from "@/lib/bank/cash-rules";
import { buildTickets, computeSalesDetail, computeSalesMetrics, D, Money, type DetailLineInput } from "@/lib/finance";
import { weakestStatus } from "@/lib/finance/data-status";
import { mappingAt, mergeTheoretical } from "@/lib/finance/recipe-versions";
import { monthlyBase, simulateHire, type StrategyBase } from "@/lib/finance/strategy";
import { detectSubscriptions, type DeclaredCharge, type Payment } from "@/lib/finance/subscriptions";
import { potentialSaving } from "@/lib/finance/supplier-offers";
import type { TheoreticalResult } from "@/lib/finance/theoretical-stock";
import { valueStock } from "@/lib/finance/valuation";
import { resteApresEnvoi } from "@/lib/purchasing/cart-sync";
import { lineFrancoQuantity } from "@/lib/purchasing/franco";
import { filterStock } from "@/lib/purchasing/stock-filter";
import { awayDuring, awayText } from "@/lib/team/absence-overlap";
import { chooseDayMinutes, minutesAfterMidnight, nightMinutesBetween } from "@/lib/team/day-hours";
import { reviewsDue } from "@/lib/team/development";
import { employedSince } from "@/lib/team/holiday-rights";
import { belowSmic } from "@/lib/team/minimum-wage";
import { monthChecks } from "@/lib/team/month-checks";
import { effectiveTrialEnd } from "@/lib/team/templates";
import { timesheetBlocks, timesheetDays } from "@/lib/team/timesheet";

/** Ventes, abonnements, stock et suivi de l'équipe, à chaque limite. Données fictives, attendus calculés à la main. */
const nov = { from: "2026-11-01", to: "2026-11-30" };
let n = 0;
const ligne = (x: Partial<DetailLineInput>): DetailLineInput => ({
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
  ...x,
});

describe("ventes", () => {
  it("tickets : remboursement vu au montant ou à la quantité, format et heure", () => {
    const t = (...x: Partial<DetailLineInput>[]) => buildTickets(x.map(ligne))[0]!;
    expect(t({ quantity: "1.000" }).flags).toEqual([]);
    expect(t({ quantity: "-1.000" }).flags).toEqual(["refund"]);
    expect(t({ amountTtc: "-11.00" }, { amountTtc: "20.00" }).flags).toEqual(["refund"]);
    expect(t({ amountTtc: "0.00", compTtc: "11.00" }).flags).toEqual(["zero_total", "comp"]);
    expect(t({ discountTtc: "1.00" }).flags).toEqual(["discount"]);
    expect(t({ formatVersion: 1 }).flags).toEqual(["v1"]);
    expect(t({ serverName: "Ana" }, { serverName: "Bob" }).flags).toEqual(["multi_server"]);
  });

  it("part du chiffre d'affaires sans nom de serveur", async () => {
    const g = (...x: Partial<DetailLineInput>[]) =>
      computeSalesDetail({
        period: nov,
        lines: x.map(ligne),
        withServerDetail: true,
        lastSyncAt: null,
        isDemo: false,
      } as never);
    const d = await g(
      { ticketRef: "A", covers: 1, amountTtc: "11.00", serverName: "Ana" },
      { ticketRef: "B", covers: 0, amountTtc: "5.00", amountHt: "30.00" },
    );
    expect(JSON.stringify(d)).toContain("75,00 % du CA HT sans cette information");
  });

  it("modes de paiement : aucune part dès qu'un mode est négatif", () => {
    const parts = (a: string, b: string) =>
      computeSalesMetrics({
        period: nov,
        sales: [
          ligne({ ticketRef: "A", amountTtc: a, paymentMethod: "Carte" }),
          ligne({ ticketRef: "B", amountTtc: b, paymentMethod: "Espèces" }),
        ],
        lastSyncAt: null,
        isDemo: false,
      }).paymentSplit.map((p) => [p.method, p.ttc.value, p.sharePct.value]);
    expect(parts("30.00", "10.00")).toEqual([
      ["Carte", "30.00", "75.00"],
      ["Espèces", "10.00", "25.00"],
    ]);
    expect(parts("30.00", "-10.00").map((p) => p[2])).toEqual([null, null]);
  });

  it("le statut le moins sûr l'emporte", () => {
    expect(weakestStatus(["real_validated", "estimated", "provisional"])).toBe("estimated");
    expect([weakestStatus([]), weakestStatus(["real_validated"])]).toEqual(["missing", "real_validated"]);
  });
});

describe("abonnements et banque", () => {
  const today = "2026-12-10";
  const p = (date: string, ht: string, x: Partial<Payment> = {}): Payment => ({
    key: "k",
    label: "Réseau Exemple",
    date,
    ht,
    ttc: ht,
    source: "facture",
    establishmentId: "r",
    ...x,
  });
  it("paiements réguliers, même de quelques centimes, et hausse", () => {
    const base = [p("2026-10-05", "0.50"), p("2026-11-05", "0.50"), p("2026-12-05", "0.60")];
    const [s] = detectSubscriptions([...base, p("2026-12-11", "0.50"), p("2026-12-06", "0")], [], today);
    expect(s).toMatchObject({
      frequency: "monthly",
      occurrences: 3,
      lastDate: "2026-12-05",
      nextDate: "2027-01-05",
      increasePct: "20.0",
      monthlyHt: "0.60",
      yearlyHt: "7.20",
      status: "actif",
    });
    // 0,61 dépasse la médiane de plus de 20 % ; deux paiements ne suffisent pas au mois.
    expect(detectSubscriptions([base[0]!, base[1]!, p("2026-12-05", "0.61")], [], today)).toEqual([]);
    expect(detectSubscriptions(base.slice(1), [], today)).toEqual([]);
    expect(detectSubscriptions(base.slice(0, 2).concat(p("2026-12-05", "0.50")), [], today)[0]!.increasePct).toBeNull();
    // Échéance du 05/01 : « à vérifier » seize jours après, pas quinze.
    const etat = (jour: string) => detectSubscriptions(base, [], jour)[0]!.status;
    expect([etat("2027-01-20"), etat("2027-01-21")]).toEqual(["actif", "a_verifier"]);
  });

  it("charge saisie : échéances comptées depuis la première, sans dérive", () => {
    const c: DeclaredCharge = {
      id: "1",
      label: "Loyer",
      category: "rent",
      recurrence: "monthly",
      amountHt: "100",
      amountTtc: "120",
      start: "2026-01-31",
      until: null,
      establishmentId: "r",
    };
    const s = (x: Partial<DeclaredCharge>) => detectSubscriptions([], [{ ...c, ...x }], today)[0];
    expect(s({})).toMatchObject({
      occurrences: 11,
      lastDate: "2026-11-30",
      nextDate: "2026-12-31",
      yearlyHt: "1200.00",
    });
    expect(s({ until: "2026-12-31" })?.nextDate).toBe("2026-12-31");
    expect(s({ until: "2026-12-30" })).toMatchObject({ nextDate: null, endsOn: "2026-12-30" });
    expect(s({ until: "2026-12-10" })).toBeDefined();
    expect([s({ until: "2026-12-09" }), s({ start: "2026-12-11" }), s({ recurrence: "none" })]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("deux factures du même montant, un indice chacune : aucune n'est choisie", () => {
    const f = (ref: string, x: Partial<InvoiceCandidate>): InvoiceCandidate => ({
      ref,
      source: "altair_purchase",
      label: "",
      number: null,
      amount: "100",
      date: "2026-11-01",
      dueDate: null,
      thirdParty: null,
      ...x,
    });
    const tx = { amount: "-100", date: "2026-12-10", label: "PRLV DURANCEL", category: null };
    const nomme = f("nom", { thirdParty: "Durancel" });
    const proche = (dueDate: string) => f("date", { thirdParty: "Zorglub", dueDate });
    expect(matchTransaction(tx, [nomme, proche("2026-12-10")], [], new Set())).toBeNull();
    expect(matchTransaction(tx, [nomme, proche("2026-12-13")], [], new Set())).toBeNull();
    expect(matchTransaction(tx, [nomme, proche("2026-12-14")], [], new Set())).toMatchObject({
      confidence: "sure",
      invoice: { ref: "nom" },
    });
  });
});

describe("stock et achats", () => {
  it("valeur du stock par les dernières entrées, même d'une demi-unité", () => {
    const v = valueStock(
      "fifo",
      "10" as never,
      {
        baseline: { quantity: "20", unitCost: "1" },
        lots: [
          { date: "2026-12-01", quantity: "0.5", unitPrice: "4" },
          { date: "2026-12-02", quantity: "0", unitPrice: "99" },
        ],
        lastPrice: "4",
      } as never,
    );
    // 0,5 × 4 + 9,5 × 1.
    expect(v.value?.toFixed()).toBe("11.50");
  });

  it("tranches d'une même fenêtre additionnées", () => {
    const part = (lineCount: number, q: string): TheoreticalResult => ({
      byItem: new Map([["i", new D(q)]]),
      coveredItems: new Set(["i"]),
      coverage: {
        coveredHt: Money.of("50"),
        totalHt: Money.of("100"),
        ratio: null,
        reliability: "none",
        lineCount,
      },
      unmapped: [],
      failed: [{ key: "x", label: "X", reason: "cycle" }],
      mapped: [
        { key: "a", label: "A", recipeId: "r", quantity: new D(q), portions: new D(2), amountHt: Money.of("10") },
      ],
      ignored: [],
    });
    const m = mergeTheoretical([part(1, "1"), part(0, "2")]);
    expect([m.byItem?.get("i")?.toFixed(), m.coverage.ratio?.toFixed(), m.coverage.lineCount]).toEqual(["3", "0.5", 1]);
    expect([m.failed.length, m.mapped.length]).toEqual([1, 1]);
    expect([m.mapped[0]!.quantity, m.mapped[0]!.portions, m.mapped[0]!.amountHt].map((x) => x.toFixed())).toEqual([
      "3",
      "4",
      "20.00",
    ]);
    const vide = mergeTheoretical([part(0, "1"), part(0, "2")]);
    expect([vide.byItem, vide.coverage.ratio, vide.coverage.reliability]).toEqual([null, null, "none"]);
  });

  it("association en vigueur un jour donné", () => {
    const h = [{ validUntil: "2026-12-31" }, { validUntil: "2026-12-10" }];
    const a = (jour: string) => mappingAt("actuelle", h, jour, (x) => x.validUntil);
    expect([a("2026-12-10"), a("2026-12-11"), a("2027-01-01")]).toEqual(["2026-12-10", "2026-12-31", "actuelle"]);
    expect(mappingAt(undefined, [], "2026-12-10", String)).toBeUndefined();
  });

  it("économie possible : fiable après un an d'achats", () => {
    const e = (x: object) => {
      const f = potentialSaving({
        lastPaidNormalized: "5",
        best: "4",
        quantity12mInBase: "0.5",
        baseLabel: "/kg",
        firstPurchaseDate: "2025-12-10",
        today: "2026-12-10",
        isDemo: false,
        ...x,
      });
      return [f.value, f.reliability];
    };
    expect(e({})).toEqual(["0.50", "high"]);
    expect(e({ firstPurchaseDate: "2025-12-11" })).toEqual(["0.50", "medium"]);
    expect(e({ firstPurchaseDate: null })).toEqual(["0.50", "medium"]);
    expect(e({ best: "6" })).toEqual(["0.00", "high"]);
    expect([e({ quantity12mInBase: "0" }), e({ best: null }), e({ unitChanged: true })]).toEqual(
      Array(3).fill([null, "none"]),
    );
  });

  it("franco, panier après envoi et produits sans mouvement", () => {
    const f = (unite: "bouteille" | "L", item: object, q = "12") =>
      lineFrancoQuantity(unite, { unit: "pièce", ...item } as never, q)?.toFixed() ?? null;
    expect(f("bouteille", { netQuantity: "33", netUnit: "cl" })).toBe("12");
    expect(f("bouteille", { netQuantity: "0", netUnit: "L" })).toBeNull();
    expect(f("bouteille", { netQuantity: "1.5", netUnit: "L" })).toBe("12");
    expect(f("bouteille", { netQuantity: "1.51", netUnit: "L" })).toBeNull();
    expect(f("bouteille", { unit: "bouteille" })).toBe("12");
    expect([f("L", { unit: "ml" }, "500"), f("L", { netQuantity: "75", netUnit: "cl" }), f("L", {})]).toEqual([
      "0.5",
      "9",
      null,
    ]);
    const l = (itemId: string, amount: string) => ({ itemId, supplierId: "s", amount });
    expect(resteApresEnvoi([l("a", "5"), l("b", "2"), l("c", "1")], [l("a", "3"), l("b", "2")])).toEqual([
      l("a", "2"),
      l("c", "1"),
    ]);
    const r = (lastMovement: string | null) => ({ status: "ok", lastMovement, item: { name: String(lastMovement) } });
    const vus = filterStock(
      [r("2026-09-11"), r("2026-09-10"), r(null)] as never,
      { q: "", famille: "", zone: "", vue: "sans-mouvement" },
      "2026-12-10",
    );
    expect(vus.rows.map((x) => x.lastMovement)).toEqual(["2026-09-10", null]);
  });
});

describe("embauche simulée", () => {
  const b: StrategyBase = {
    period: { from: "2026-09-01", to: "2026-11-30" },
    months: 3,
    revenueHt: "90000",
    covers: 3000,
    revenueStatus: "real_validated",
    chargesByCategory: [
      { category: "food", amountHt: "27000" },
      { category: "payroll", amountHt: "27000" },
      { category: "rent", amountHt: "18000" },
    ],
    employerChargePct: "40",
    lastSyncAt: null,
    isDemo: false,
  };
  it("coût chargé, résultat après et avertissements", () => {
    const m = monthlyBase(b)!;
    // Par mois : 30 000 − 9 000 − 9 000 − 6 000 = 6 000 ; marge sur coûts variables 70 %.
    expect([m.result.toFixed(), m.marginRate.toFixed(), m.avgTicket?.toFixed()]).toEqual(["6000", "0.7", "30"]);
    const h = simulateHire(b, { grossMonthly: "2000", extraRevenueHt: "1000" });
    const v = Object.fromEntries(h.figures.map((f) => [f.key, f.value]));
    expect([v.hire_cost, v.hire_result_before, v.hire_result_after]).toEqual(["2800.00", "6000.00", "3900.00"]);
    const dit = (x: StrategyBase, i: object) => JSON.stringify(simulateHire(x, i));
    expect(dit(b, { grossMonthly: "2000" })).not.toContain("Pas de chiffre d'affaires sur les 3 derniers mois");
    expect(dit({ ...b, revenueHt: null }, { grossMonthly: "2000" })).toContain(
      "Pas de chiffre d'affaires sur les 3 derniers mois",
    );
    expect(dit(b, {})).toContain("Indiquez un salaire brut mensuel");
    expect(dit({ ...b, employerChargePct: null }, { grossMonthly: "2000" })).toContain("non renseigné");
  });
});

describe("équipe", () => {
  it("emploi sans coupure : un jour d'écart suffit à repartir de zéro", () => {
    const c = (startDate: string, endDate: string | null) => ({ kind: "cdd", startDate, endDate }) as never;
    const suite = [c("2026-04-01", null), c("2026-01-01", "2026-03-31")];
    expect(employedSince([...suite, c("2025-01-01", "2025-12-30")], "2026-05-01")).toBe("2026-01-01");
    expect(employedSince([...suite, c("2025-01-01", "2025-12-31")], "2026-05-01")).toBe("2025-01-01");
    expect(employedSince([c("2026-04-01", null), c("2024-01-01", null)], "2026-05-01")).toBe("2024-01-01");
    expect(employedSince(suite, "2025-12-31")).toBeNull();
  });

  it("collègues absents : jours qui se suivent regroupés, limités à la demande", () => {
    const s = (employeeId: string, from: string, to = from, waiting = false) => ({
      employeeId,
      name: employeeId.toUpperCase(),
      from,
      to,
      part: "journee",
      waiting,
    });
    const r = awayDuring({ employeeId: "moi", startDate: "2026-12-10", endDate: "2026-12-15", part: "journee" }, [
      s("moi", "2026-12-11"),
      s("b", "2026-12-14", "2026-12-20", true),
      s("a", "2026-12-12"),
      s("a", "2026-12-08", "2026-12-11"),
      s("a", "2026-12-14"),
      s("c", "2026-12-15"),
      s("d", "2026-12-16"),
      s("d", "2026-12-09"),
    ]);
    expect(awayText(r)).toBe("A du 10/12 au 12/12, A le 14/12, C le 15/12, B du 14/12 au 15/12");
  });

  it("heures de nuit et après minuit", () => {
    expect(
      [
        ["18:00", "02:00"],
        ["05:00", "09:00"],
        ["22:00", "07:00"],
        ["23:00", "22:30"],
        ["09:00", "17:00"],
      ].map(([a, b]) => nightMinutesBetween(a!, b!)),
    ).toEqual([240, 120, 540, 510, 0]);
    expect([
      minutesAfterMidnight("18:00", "02:00"),
      minutesAfterMidnight("09:00", "17:00"),
      minutesAfterMidnight("09:00", "09:00"),
    ]).toEqual([120, 0, 540]);
  });

  it("fin d'essai après un renouvellement", () => {
    const c = { kind: "cdi", category: "zz", startDate: "2026-01-01", trialEndDate: "2026-02-28" };
    const fin = (x: object, signe = "2026-02-28") => effectiveTrialEnd({ ...c, ...x }, signe);
    expect(fin({})).toBe("2026-04-30");
    expect(fin({}, "2026-03-01")).toBe("2026-02-28");
    expect(fin({ trialEndDate: "2026-03-01" })).toBe("2026-03-01");
    expect(fin({ kind: "cdd" })).toBe("2026-02-28");
    expect(fin({ trialEndDate: null })).toBeNull();
  });

  it("salaire sans durée connue : rien à comparer au minimum légal", () => {
    const s = (weeklyHours: string | null, monthlyGross = "1000") =>
      belowSmic({ kind: "cdi", hourlyRateGross: null, monthlyGross, weeklyHours } as never, null, "2026-12-01");
    // 1 000 € ÷ (35 × 52 ÷ 12) = 6,59 €.
    expect(s("35")?.rate).toBe("6.59");
    expect([s("0"), s(null), s("35", "9000")]).toEqual([null, null, null]);
  });

  it("entretien prévu sans date : rien de planifié", () => {
    const e = (kind: string, status: string, scheduledOn: string | null) => ({
      id: "1",
      kind,
      status,
      doneOn: null,
      scheduledOn,
    });
    const prevu = (x: ReturnType<typeof e>) =>
      JSON.stringify(reviewsDue("2026-01-10", [x], "2026-12-10")).includes('"scheduledOn":"2026-12-20"');
    expect(prevu(e("professionnel", "prevu", "2026-12-20"))).toBe(true);
    expect(prevu(e("professionnel", "annule", "2026-12-20"))).toBe(false);
    expect(prevu(e("autre", "prevu", "2026-12-20"))).toBe(false);
    expect(() => reviewsDue("2026-01-10", [e("professionnel", "prevu", null)], "2026-12-10")).not.toThrow();
  });

  it("relevé d'heures : une absence seule garde sa ligne", () => {
    const jours = timesheetDays("2026-12", [], [], [{ date: "2026-12-10", kind: "conge_paye", part: "journee" }]);
    const abs = jours[9]!.absence;
    expect(abs).not.toBe("");
    const t = timesheetBlocks("2026-12", jours, { contractLabel: null });
    expect(JSON.stringify(t)).toContain(JSON.stringify(["jeu. 10/12", "-", "-", abs, "-", ""]));
    expect(chooseDayMinutes([], [], { plannedFallback: "any" })).toMatchObject({ minutes: 0, method: null });
  });

  it("pauses non notées : le lien ouvre le premier jour, trois dates écrites au plus", () => {
    const c = monthChecks({
      establishmentId: "r",
      month: "2026-11",
      plannedOnly: [],
      pendingClock: 0,
      noShows: [],
      withoutContract: [],
      withoutHours: [],
      pendingAdvances: 0,
      sickness: [],
      entriesWithoutDpae: [],
      exits: [],
      withoutBreak: [
        { name: "A", days: ["2026-11-12", "2026-11-10", "2026-11-11"] },
        { name: "B", days: ["2026-11-09", "2026-11-12", "2026-11-13", "2026-11-14"] },
      ],
    });
    expect(c).toHaveLength(1);
    expect(c[0]!.href).toMatch(/&d=2026-11-09$/);
    expect(c[0]!.detail).toContain("B (4 jours)");
    expect(c[0]!.detail).not.toContain("A (3 jours)");
  });
});
