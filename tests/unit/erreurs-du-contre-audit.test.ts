/** Endroits où une erreur glissée au hasard n'était vue par aucun essai (contre-audit du 28/12/2026). Données fictives. */
import { describe, expect, it } from "vitest";
import { computeSalesMetrics, Money, type SaleLineInput } from "@/lib/finance";
import { mergeTheoretical } from "@/lib/finance/recipe-versions";
import { computeHourlyProfit, profitBuckets, sumProfitLines, type ProfitLine } from "@/lib/finance/profit";
import { premiumSegments } from "@/lib/finance/shift-cost";
import { potentialSaving } from "@/lib/finance/supplier-offers";
import { newSensorToken } from "@/lib/haccp/automation";
import { planHaccp } from "@/lib/haccp/pms-dangers";
import { parseRecall } from "@/lib/haccp/recalls";
import { moreOrders } from "@/lib/purchasing/order-history";
import { guessProductSheet } from "@/lib/purchasing/product-images";
import { contentInName } from "@/lib/purchasing/written-content";
import { foodCostFigures } from "@/lib/stock/food-cost";
import { matchInvoiceLine, type ItemForMatch } from "@/lib/stock/invoice-line-pricing";
import { proposePlanning, type AutoPlanningInput } from "@/lib/team/auto-planning";
import { productivityOf } from "@/lib/team/auto-planning-habitudes";
import { contractWarnings } from "@/lib/team/contract-checks";
import { dpaeLines } from "@/lib/team/dpae";
import { chainToday, monthAfterContract, versionInPeriod } from "@/lib/team/hr";
import { readPayslip } from "@/lib/team/payslip-check";
import { detectPeriod, matchPages, nameScore } from "@/lib/team/payslip-split";
import { cdiDoc } from "@/lib/team/templates";
import { monthlyFromHourly, paidMonthlyHours } from "@/lib/team/salary";

const nov = { from: "2026-11-01", to: "2026-11-30" };

describe("ventes", () => {
  const vente = (x: Partial<SaleLineInput> = {}) =>
    ({
      id: "l1",
      establishmentId: "E1",
      businessDate: "2026-11-30",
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
    }) as SaleLineInput;
  const chiffres = (sales: SaleLineInput[], payments: object[] = []) =>
    computeSalesMetrics({ period: nov, sales, payments: payments as never, lastSyncAt: null, isDemo: false });

  it("paiement du dernier jour de la période compté, celui du lendemain non", () => {
    const paye = (businessDate: string) =>
      chiffres(
        [vente()],
        [{ establishmentId: "E1", businessDate, ticketRef: "T1", method: "Espèces", amountTtc: "11.00" }],
      ).paymentSplit.map((p) => [p.method, p.ttc.value, p.ttc.key, p.sharePct.key]);
    const [dernier] = paye("2026-11-30");
    expect(dernier!.slice(0, 2)).toEqual(["Espèces", "11.00"]);
    expect(dernier![3]).toBe(String(dernier![2]).replace("payment_", "payment_share_"));
    expect(dernier![2]).not.toBe("payment_none");
    expect(paye("2026-12-01")).toEqual([]);
  });

  it("taux de remise : sans remise ni offert dans les ventes, c'est une donnée manquante", () => {
    const { discountRatePct } = chiffres([vente()]);
    expect(discountRatePct.value).toBeNull();
    expect(discountRatePct.warnings).toEqual(["Remises ou offerts absents des ventes importées : Donnée manquante."]);
  });

  it("quantité d'un produit : complète, puis avec deux lignes sans quantité", () => {
    const quantite = (...q: (string | null)[]) =>
      chiffres(q.map((quantity, i) => vente({ id: `l${i}`, product: "Café", quantity } as never))).topProducts.rows[0]!
        .quantity!;
    expect(quantite("1", "2")).toMatchObject({ value: "3.000", reliability: "high", warnings: [] });
    expect(quantite("1", null, null)).toMatchObject({
      value: "1.000",
      reliability: "low",
      warnings: ["2 lignes sans quantité : total sous-estimé."],
    });
  });
});

describe("bénéfice", () => {
  const chiffre = (value: string | null, reliability = "high") => ({
    key: "x",
    label: "X",
    value,
    unit: "EUR",
    period: nov,
    status: value === null ? "missing" : "estimated",
    reliability: value === null ? "none" : reliability,
    formula: "f",
    sources: [],
    evidence: [],
    warnings: [],
    lastSyncAt: null,
    computedAt: "2026-12-01T00:00:00.000Z",
    validation: "not_validated",
    isDemo: false,
  });
  const ligne = (ca: string | null) =>
    ({
      revenueHt: chiffre(ca),
      costOfGoods: chiffre("30.00", "medium"),
      payroll: chiffre("20.00"),
      otherCharges: chiffre("10.00"),
      profitBeforeTax: chiffre("40.00"),
      tax: chiffre("10.00"),
      profitAfterTax: chiffre("30.00"),
    }) as unknown as ProfitLine;

  it("deux sociétés : fiable si les deux le sont, peu fiable dès qu'un montant manque", () => {
    expect(sumProfitLines([ligne("100.00"), ligne("50.00")]).revenueHt).toMatchObject({
      value: "150.00",
      reliability: "high",
    });
    expect(sumProfitLines([ligne("100.00"), ligne(null)]).revenueHt).toMatchObject({
      value: "100.00",
      reliability: "low",
    });
  });

  it("semaine de sept jours : entière ; de six jours : partielle", () => {
    const semaine = (to: string) => profitBuckets({ from: "2026-12-07", to }, "week")[0]!.label.endsWith("partielle");
    expect([semaine("2026-12-13"), semaine("2026-12-12")]).toEqual([false, true]);
  });

  it("à l'heure : la fiabilité de la journée est gardée, un total du jour inconnu la fait baisser", () => {
    const heures = (jour: ProfitLine) =>
      computeHourlyProfit({
        date: "2026-11-02",
        day: jour,
        salesHtByHour: Array.from({ length: 24 }, (_, h) => (h === 12 ? "100.00" : null)),
        untimedHt: "0",
        staffMinutes: Array.from({ length: 24 }, (_, h) => (h === 12 ? 60 : 0)),
        taxRatePct: null,
      } as never).rows[0]!.line;
    expect([heures(ligne("100.00")).revenueHt.reliability, heures(ligne("100.00")).costOfGoods.reliability]).toEqual([
      "high",
      "medium",
    ]);
    expect(heures(ligne(null)).revenueHt.reliability).toBe("low");
  });
});

describe("achats et stock", () => {
  it("économie possible : quelques centimes d'écart ne se disent pas « déjà au niveau »", () => {
    const eco = (paye: string) =>
      potentialSaving({
        lastPaidNormalized: paye,
        best: "2.00",
        quantity12mInBase: "10",
        baseLabel: "au kg",
        firstPurchaseDate: "2025-01-01",
        today: "2026-12-10",
        isDemo: false,
      });
    expect([eco("2.50").value, eco("2.50").warnings.join().includes("déjà au niveau")]).toEqual(["5.00", false]);
    expect([eco("2.00").value, eco("2.00").warnings.join().includes("déjà au niveau")]).toEqual(["0.00", true]);
  });

  it("référence de trois caractères : elle suffit ; deux : trop courte", () => {
    const produit = (reference: string): ItemForMatch => ({
      id: "a",
      name: "Entrecôte de bœuf",
      unit: "kg",
      packSize: null,
      aliases: [],
      references: [reference],
    });
    const lu = (r: string) =>
      matchInvoiceLine({ label: "Zébu fumé tranché", reference: r, quantity: "1" }, "F", [produit(r)], new Map());
    expect(lu("A12")).toMatchObject({ kind: "lie", itemId: "a", method: "reference" });
    expect(lu("A1")).not.toMatchObject({ kind: "lie" });
  });

  it("une seule tranche : la consommation est rendue telle quelle", () => {
    const seule = { byItem: null, coverage: { lineCount: 1 } } as never;
    expect(mergeTheoretical([seule])).toBe(seule);
  });

  it("bouton de suite des commandes : une, deux, quarante au plus", () => {
    expect([moreOrders(40, 41), moreOrders(40, 42), moreOrders(40, 200)]).toEqual([
      "Afficher la suivante",
      "Afficher les 2 suivantes",
      "Afficher les 40 suivantes",
    ]);
  });

  it("produit créé depuis un nom : au kilo seulement dans une famille qui se pèse", () => {
    expect(guessProductSheet("Liquide vaisselle")).toMatchObject({ family: "Hygiène et entretien", unit: "pièce" });
    expect(guessProductSheet("Entrecôte de bœuf").unit).toBe("kg");
  });

  it("deux contenances qui se contredisent dans un nom : dites « colis »", () => {
    expect([contentInName("Jus d'orange 1L 2L", "L"), contentInName("Farine 1kg 5kg", "kg")]).toEqual([
      "colis",
      "colis",
    ]);
  });

  it("inventaire de fin incomplet : aucun chiffre, et aucun produit dit « sans coût »", () => {
    const f = foodCostFigures({
      rows: [],
      sales: null,
      period: nov,
      periodDays: 30,
      stockReliability: "medium",
      theoreticalMissing: true,
      isDemo: false,
      closingIncomplete: true,
    });
    expect([f.actual.value, f.actual.warnings]).toEqual([null, []]);
  });

  it("montants : égaux seulement si la somme est la même", () => {
    expect([Money.of("1").equals(Money.of("1.00")), Money.of("1").equals(Money.of("2"))]).toEqual([true, false]);
  });
});

describe("HACCP", () => {
  it("jeton d'une sonde : 32 octets, soit 43 caractères après le préfixe", () => {
    expect(newSensorToken().token).toMatch(/^alts_[A-Za-z0-9_-]{43}$/);
  });

  it("adresse d'une fiche de rappel gardée jusqu'à 500 caractères", () => {
    const debut = "https://rappel.conso.gouv.fr/fiche-rappel/";
    const adresse = (n: number) =>
      parseRecall({
        id: 1,
        date_publication: "2026-12-01T15:51:28+00:00",
        categorie_produit: "alimentation",
        libelle: "Pizza",
        lien_vers_la_fiche_rappel: debut.padEnd(n, "1"),
      } as never)!.ficheUrl;
    expect([adresse(500)?.length, adresse(501)?.length]).toEqual([500, 500]);
  });
});

describe("maintien au chaud", () => {
  it("dans le tableau des dangers dès qu'un seul équipement tient au chaud", () => {
    const plan = (...genres: string[]) =>
      JSON.stringify(
        planHaccp({
          equipment: genres.map((kind) => ({ name: kind, kind, tempTracked: false, readingsPerDay: 1 })),
          cleaning: [],
          checklists: [],
          coolingMethods: [],
          suppliers: [],
          shelfLife: { recipes: [], items: [] },
          activity: null,
          profile: null,
        } as never),
      ).includes("Bain-marie, étuve");
    expect([plan("refrigerateur", "maintien_chaud"), plan("refrigerateur"), plan()]).toEqual([true, false, false]);
  });
});

describe("contrats et salaires", () => {
  it("déclaration d'embauche : femme, homme, ou sexe non saisi", () => {
    const sexe = (gender: string | null) =>
      dpaeLines(
        { companyName: "Exemple" } as never,
        { gender, firstName: "A", lastName: "B", birthName: "B" } as never,
        { kind: "cdi", startDate: "2026-12-01", trialEndDate: null } as never,
      ).find((l) => l.label === "Sexe")!.value;
    expect([sexe("F"), sexe("M"), sexe(null)]).toEqual(["Féminin", "Masculin", null]);
  });

  const v = (startDate: string, endDate: string | null) => ({ startDate, endDate });
  it("48 h par semaine acceptées, pas plus", () => {
    // 35 + 4 × 1,10 + 4 × 1,20 + 5 × 1,50 = 51,7 h payées par semaine ; × 52 ÷ 12 = 224,0333 h par mois.
    expect(paidMonthlyHours("48")?.toFixed(4)).toBe("224.0333");
    expect(monthlyFromHourly("10", "48")).toBe("2240.33");
    expect(paidMonthlyHours("48.01")).toBeNull();
  });

  it("contrat d'une heure par semaine : signalé sous le minimum de 24 h, comme à 23 h ; 24 h non", () => {
    const signale = (weeklyHours: string) =>
      contractWarnings({
        kind: "cdi",
        category: "employe",
        startDate: "2026-12-01",
        endDate: null,
        trialEndDate: null,
        weeklyHours,
      } as never).some((x) => x.startsWith("Temps partiel de"));
    expect(["1", "23", "24"].map(signale)).toEqual([true, true, false]);
  });

  it("contrat qui commence ou finit le jour même de la limite", () => {
    expect(versionInPeriod([{ versions: [v("2026-11-30", null)] }], nov.from, nov.to)).toEqual(v("2026-11-30", null));
    expect(versionInPeriod([{ versions: [v("2026-12-01", null)] }], nov.from, nov.to)).toBeNull();
    const chaine = (debut: string, fin: string | null) => ({
      root: { startDate: debut },
      versions: [{ endDate: fin }],
    });
    const [recente, ancienne] = [chaine("2026-11-01", "2026-11-10"), chaine("2026-01-01", "2026-12-10")];
    expect(chainToday([recente, ancienne], "2026-12-10")).toBe(ancienne);
    expect(chainToday([recente, ancienne], "2026-12-11")).toBe(recente);
    const suite = (debut: string) =>
      monthAfterContract(
        [v("2026-01-01", "2026-10-15"), v(debut, null)].map((c) => ({ ...c, endReason: null })),
        nov.from,
        nov.to,
      );
    expect(suite("2026-11-30")).toBeNull();
  });

  it("temps partiel de 20 h : 10 % sur les deux premières heures en plus, 25 % ensuite", () => {
    expect(premiumSegments(1200, 1400, 1200)).toEqual([
      { minutes: 120, pct: "10", extra: true },
      { minutes: 80, pct: "25", extra: true },
    ]);
    // Même limite quand le shift commence dans la deuxième heure.
    expect(premiumSegments(1310, 1400, 1200).map((x) => [x.minutes, x.pct])).toEqual([
      [10, "10"],
      [80, "25"],
    ]);
  });
});

describe("contrat sans durée écrite", () => {
  it("la clause des heures supplémentaires y est, comme à temps plein ; pas à temps partiel", () => {
    const texte = (weeklyHours: string | null) =>
      JSON.stringify(
        cdiDoc(
          { companyName: "Exemple", siret: "98765432100011", city: "Paris" } as never,
          { gender: "F", firstName: "Lucie", lastName: "Fictive", birthName: "Fictive" } as never,
          {
            id: "c",
            kind: "cdi",
            startDate: "2026-12-01",
            position: "Serveuse",
            category: "employe",
            weeklyHours,
          } as never,
          { team: "Salle" },
          new Date("2026-12-01T10:00:00Z"),
        ),
      ).includes("à effectuer des heures supplémentaires sans");
    expect([null, "35", "39", "24"].map(texte)).toEqual([true, true, true, false]);
  });
});

describe("bulletins de paie", () => {
  const salarie = (id: string, firstName: string, lastName: string, nir: string | null = null) => ({
    id,
    firstName,
    lastName,
    birthName: lastName,
    nir,
  });
  it("même numéro de sécurité sociale sur deux fiches : le nom départage, la page n'est pas un état collectif", () => {
    const nir = "2 95 03 69 123 456 78".replaceAll(" ", "");
    const page = `Bulletin de paie Madame Lucie FICTIVE numéro de sécurité sociale ${nir} emploi serveuse`;
    const [r] = matchPages([page], [salarie("a", "Lucie", "Fictive", nir), salarie("b", "Paul", "Exemple", nir)]);
    expect(r!.reason).not.toBe("recap");
    expect(r!.employeeId).toBe("a");
  });

  it("prénom ou nom vide : aucune ressemblance", () => {
    expect(nameScore("BULLETIN DUPONT", salarie("a", "", "Dupont"))).toBe(0);
    expect(nameScore("BULLETIN ALEX", salarie("a", "Alex", ""))).toBe(0);
  });

  it("mois de paie : deux fois « novembre 2026 » l'emporte sur une période écrite une fois", () => {
    expect(detectPeriod("Période du 01/12/2026. Novembre 2026, congés de novembre 2026")).toBe("2026-11");
    expect(detectPeriod("Période du 01/12/2026. Novembre 2026")).toBe("2026-12");
  });

  it("heures supplémentaires à quatre décimales, seules sur leur ligne : lues", () => {
    const lu = readPayslip(`${"BULLETIN DE PAIE ".padEnd(100, "x")}\nHeures supplémentaires 12,5000`);
    expect(lu.found.heuresSup?.total).toBe("12.50");
  });
});

describe("planning proposé", () => {
  const jour = "2026-12-08";
  const jours = Array.from({ length: 7 }, (_, i) => `2026-12-${String(7 + i).padStart(2, "0")}`);
  const midi = { team: "Salle", startTime: "11:00", endTime: "15:00", breakMinutes: 0, tag: null };
  const entree = (x: Partial<AutoPlanningInput> = {}): AutoPlanningInput => ({
    monday: jours[0]!,
    days: jours.map((date) => ({ date, forecastHt: date === jour ? "400" : null, closed: false, labels: [] })),
    targetProductivityHt: "100",
    historyRevenueHt: null,
    history: [{ ...midi, employeeId: "parti", date: "2026-12-01" }],
    historyWeeks: 1,
    employees: ["a", "b"].map((id) => ({
      id,
      name: id === "a" ? "Alice Exemple" : "Bruno Exemple",
      team: "Salle",
      contractMinutes: 2100,
      activeDays: jours,
    })),
    existing: [],
    previousDay: [],
    absences: [],
    ...x,
  });

  it("à égalité, le shift va à la personne déjà présente à l'autre service du jour", async () => {
    const soir = { ...midi, startTime: "18:00", endTime: "20:00", employeeId: "b", date: jour };
    const r = await proposePlanning(
      entree({
        days: jours.map((date) => ({ date, forecastHt: date === jour ? "600" : null, closed: false, labels: [] })),
        existing: [{ id: "s", ...soir } as never],
      }),
    );
    expect(r.shifts.map((s) => [s.date, s.startTime, s.employeeId])).toEqual([[jour, "11:00", "b"]]);
  });

  it("aucune heure à l'historique : productivité inconnue, jamais une division par zéro", () => {
    const p = productivityOf(entree({ targetProductivityHt: null, historyRevenueHt: "5000", history: [] }));
    expect(p).toEqual({ value: null, source: "inconnue" });
  });
});
