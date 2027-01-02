/**
 * Seuils et cas limites qu'une erreur glissée au hasard pouvait déplacer sans qu'aucun essai ne le voie (C12-321), troisième
 * partie. Résultats attendus calculés à la main ; données fictives uniquement.
 */
import { describe, expect, it } from "vitest";
import { statementGap } from "@/lib/bank/closing-balance";
import { D, Money, inventoryChain, type InventorySnapshot } from "@/lib/finance";
import { targetsFromBase } from "@/lib/finance/budget-growth";
import { yearGoal } from "@/lib/finance/budget-year";
import { figureChange } from "@/lib/finance/compare";
import type { Figure } from "@/lib/finance/data-status";
import { depreciationExpenses } from "@/lib/finance/depreciation";
import { explainProfit } from "@/lib/finance/explain";
import { parseMonth } from "@/lib/finance/fixed-charges";
import { fmtPayrollHours } from "@/lib/finance/payroll-cost-commun";
import { compareRfq } from "@/lib/finance/price-request";
import type { ProfitLine } from "@/lib/finance/profit";
import { treasuryAlertsToSend } from "@/lib/finance/treasury-reminders";
import { listeCourte } from "@/lib/haccp/alerts";
import { hygieneProofOf } from "@/lib/haccp/personnel";
import { needsApproval } from "@/lib/purchasing/cost-centers";
import { weeklyDigestText } from "@/lib/purchasing/establishment-ranking";
import { readKeptForm } from "@/lib/purchasing/offline-send";
import { itemNeed } from "@/lib/purchasing/order-day";
import { amountInCurrentPack } from "@/lib/purchasing/pack-count";
import { autoDecision } from "@/lib/purchasing/price-list-inbox";
import { priceInStockUnit } from "@/lib/stock/invoice-line-pricing";
import { compareWithPlan, dueMinutes } from "@/lib/team/clock";
import { kioskStatus } from "@/lib/team/emargement";
import { addMonths as moisPlus, packInspectorLabel } from "@/lib/team/inspection-pack";
import { internshipWarnings } from "@/lib/team/internships";
import { splitLeave } from "@/lib/team/leave-split";
import { endReasonHint } from "@/lib/team/notice-period";
import {
  checkEmployeeWeek,
  dstWeekendDays,
  elapsedSpanMinutes,
  replacementCandidates,
  shiftInstants,
  shortNoticeDays,
  type PlannedShift,
  type WeekCheckOptions,
} from "@/lib/team/planning";
import { ruleFor } from "@/lib/team/transport";

const LUNDI = "2026-12-07";
const poste = (startTime: string, endTime: string, date = LUNDI): PlannedShift => ({
  id: `${date}${startTime}`,
  employeeId: "a",
  team: "Salle",
  date,
  startTime,
  endTime,
  breakMinutes: 0,
});

describe("planning : alertes d'une journée", () => {
  const messages = (shifts: PlannedShift[], opts: WeekCheckOptions) =>
    checkEmployeeWeek("a", "Salle", LUNDI, shifts, [], opts).map((a) => a.message);
  const partiel = (...shifts: PlannedShift[]) =>
    messages(shifts, { partTime: true }).filter((m) => m.startsWith("Temps partiel le"));

  it("coupure d'un temps partiel : 5 h au plus ; au-delà de 2 h, 3 h de travail de chaque côté", () => {
    expect(partiel(poste("10:00", "14:00"), poste("19:00", "22:00"))).toEqual([]);
    expect(partiel(poste("10:00", "14:00"), poste("19:01", "22:01"))[0]).toContain("5 h au plus");
    expect(partiel(poste("10:00", "12:59"), poste("15:00", "18:00"))[0]).toContain("au moins 3 h de travail");
    expect(partiel(poste("10:00", "12:59"), poste("14:59", "18:00"))).toEqual([]);
  });
  it("disponible de 10 h à 18 h : le créneau pile passe, une minute avant ou après est rappelée", () => {
    const opts: WeekCheckOptions = {
      availability: [{ weekday: 1, status: "partiel", fromTime: "10:00", toTime: "18:00" }],
    };
    const rappel = (a: string, b: string) => messages([poste(a, b)], opts).some((m) => m.includes("hors du créneau"));
    expect([rappel("10:00", "18:00"), rappel("09:59", "18:00"), rappel("10:00", "18:01")]).toEqual([false, true, true]);
  });
  it("horaire changé après la publication : signalé à moins de 7 jours", () => {
    const publie = new Date("2026-12-01T09:00:00Z"),
      change = new Date("2026-12-02T09:00:00Z");
    expect(shortNoticeDays("2026-12-08", change, publie)).toBe(6);
    expect(shortNoticeDays("2026-12-09", change, publie)).toBeNull();
    expect(shortNoticeDays("2026-12-02", change, publie)).toBe(0);
    expect(shortNoticeDays("2026-12-01", change, publie)).toBeNull();
  });
  it("remplaçants d'un jour : prénom et initiale, le moins chargé d'abord", () => {
    const ligne = (id: string, firstName: string, lastName: string, minutes: number) => ({
      employee: { id, firstName, lastName, team: "Salle" },
      absences: [],
      minutes,
    });
    expect(
      replacementCandidates([ligne("1", "Ana", "Fictive", 600), ligne("2", "Bo", "Exemple", 300)], [], LUNDI, "Salle"),
    ).toEqual([
      { id: "2", name: "Bo E.", minutes: 300 },
      { id: "1", name: "Ana F.", minutes: 600 },
    ]);
  });
});

describe("planning : minuit et changement d'heure", () => {
  it("un shift fini à minuit se termine le lendemain à 0 h, heure de Paris", () => {
    expect(shiftInstants(LUNDI, "18:00", "00:00")).toEqual({
      start: new Date("2026-12-07T17:00:00Z"),
      end: new Date("2026-12-07T23:00:00Z"),
    });
    expect(elapsedSpanMinutes(LUNDI, "18:00", "00:00")).toBe(360);
  });
  it("nuit du 27 au 28 mars 2027 : une heure de moins ; du 30 au 31 octobre : une de plus", () => {
    expect(elapsedSpanMinutes("2027-03-27", "22:00", "06:00")).toBe(7 * 60);
    expect(elapsedSpanMinutes("2027-10-30", "22:00", "06:00")).toBe(9 * 60);
    expect(dstWeekendDays("2026-12-01", "2027-12-31")).toEqual([
      "2027-03-27",
      "2027-03-28",
      "2027-10-30",
      "2027-10-31",
    ]);
  });
});

describe("pointage : écarts avec le prévu", () => {
  // Décembre : 12 h à Paris = 11 h UTC.
  const a = (h: string) => new Date(`2026-12-07T${h}:00Z`);
  const midi = poste("10:00", "14:00"),
    soir = poste("18:00", "22:00");
  it("service du soir sans pointage : dit passé 5 minutes de retard, pas avant", () => {
    const session = { start: a("09:00"), end: a("13:00"), breakMinutes: 0, breaks: [] } as unknown as Parameters<
      typeof compareWithPlan
    >[1][number];
    const dit = (h: string) => compareWithPlan([midi, soir], [session], a(h), LUNDI);
    expect(dit("17:05")).toEqual([]);
    expect(dit("17:06")).toEqual(["Service de 18:00 sans pointage"]);
  });
  it("heures dues à cet instant : le service du soir compte dès son début ; le lendemain, tout compte", () => {
    expect(dueMinutes([midi, soir], LUNDI, a("16:59"))).toBe(240);
    expect(dueMinutes([midi, soir], LUNDI, a("17:00"))).toBe(480);
    expect(dueMinutes([midi, soir], LUNDI, new Date("2026-12-08T08:00:00Z"))).toBe(480);
    expect(dueMinutes([midi, soir], "2026-12-08", a("17:00"))).toBe(0);
  });
  it("borne : reparti pile à la fin du service, terminé ; le service du soir reste à venir", () => {
    const etat = (shifts: PlannedShift[], sorti: string, h: string) =>
      kioskStatus({ shifts, last: { kind: "out", at: a(sorti) }, now: a(h) });
    expect(etat([midi], "13:00", "13:01")).toBe("termine");
    expect(etat([midi, soir], "13:00", "14:00")).toBe("a_venir");
    expect(etat([midi, soir], "13:00", "17:06")).toBe("en_retard");
  });
});

describe("contrats, congés et stages", () => {
  it("jours de fractionnement : 24 jours l'été, il ne reste rien à fractionner", () => {
    const jours = (from: string, n: number) => {
      const out: { date: string; kind: string; part: string }[] = [];
      for (let t = Date.parse(`${from}T12:00:00Z`); out.length < n; t += 86_400_000) {
        const d = new Date(t);
        if (d.getUTCDay()) out.push({ date: d.toISOString().slice(0, 10), kind: "conge_paye", part: "journee" });
      }
      return out;
    };
    const gain = (ete: number, hiver: number) =>
      splitLeave({
        absences: [...jours("2026-07-06", ete), ...jours("2026-11-16", hiver)] as never,
        adjustments: [],
        unit: "ouvrables",
        today: "2026-12-20",
      })?.extra ?? 0;
    expect([gain(12, 2), gain(12, 3), gain(12, 5), gain(12, 6)]).toEqual([0, 1, 1, 2]);
    // 21 jours l'été : 3 jours du congé principal restent ; 22 : 2 jours, trop peu.
    expect([gain(21, 6), gain(22, 6), gain(24, 6), gain(26, 6)]).toEqual([1, 0, 0, 0]);
  });
  it("CDD rompu pour un CDI : un jour de préavis par semaine, 2 semaines au plus, 1 au moins", () => {
    const phrase = (endDate: string) =>
      endReasonHint(
        "demission",
        { kind: "cdd", category: "employe", startDate: "2026-12-01", endDate, since: "2026-12-01" },
        "2026-12-10",
      )!;
    expect(phrase("2026-12-04")).toMatch(/Préavis : 1 jour ouvré,/);
    expect(phrase("2027-01-12")).toMatch(/Préavis : 6 jours ouvrés,/);
    expect(phrase("2027-12-01")).toMatch(/Préavis : 2 semaines,/);
  });
  it("gratification d'un stage : le minimum de l'année en cours, sinon du début ou de la fin", () => {
    const stage = { startDate: "2025-09-01", endDate: "2026-02-27", weeklyHours: "35", monthlyGross: null };
    const dit = (today: string, hourlyRateGross: string | null) =>
      internshipWarnings({ ...stage, hourlyRateGross }, today, true).join(" ");
    expect(dit("2025-08-01", null)).toContain("4,35 € de l'heure au moins");
    expect(dit("2026-01-15", null)).toContain("4,50 € de l'heure au moins");
    expect(dit("2027-06-01", null)).toContain("4,50 € de l'heure au moins");
    expect(dit("2026-01-15", "4.50")).toBe("");
    expect(dit("2026-01-15", "4.49")).toContain("sous le minimum de 4,50 €");
  });
  it("mois suivant et précédent d'un dossier de contrôle, au changement d'année", () => {
    expect([moisPlus("2026-12", 1), moisPlus("2027-01", -1), moisPlus("2026-10", 14)]).toEqual([
      "2027-01",
      "2026-12",
      "2027-12",
    ]);
  });
  it("remboursement du transport : aucune règle avant la première, dit clairement", () => {
    expect(() => ruleFor("1990-01-01")).toThrow("Aucune règle de transport pour le 1990-01-01");
    expect(ruleFor("2028-01-01").exemptMaxRatePct).toBeNull();
  });
});

describe("finance : totaux et seuils", () => {
  const fig = (value: string | null, unit: Figure["unit"]) => ({ key: "k", label: "l", value, unit }) as Figure;
  it("écart d'heures : moins d'une heure, égal, en baisse", () => {
    const ecart = (a: string, b: string) => figureChange(fig(a, "minutes"), fig(b, "minutes")).text;
    expect(ecart("165", "120")).toBe("+0 h 45");
    expect(ecart("120", "245")).toBe("−2 h 05");
    expect(ecart("120", "120")).toBe("0 h 00");
  });
  it("heures de paie : 59 min, 12 h 30, 7 h", () => {
    expect([59, 750, 420, 425].map(fmtPayrollHours)).toEqual(["0 h 59", "12 h 30", "7 h", "7 h 05"]);
  });
  it("mois saisi : de 2000 à 2100", () => {
    expect(["1999-12", "2000-01", "2100-12", "2101-01", "2026-13"].map(parseMonth)).toEqual([
      null,
      "2000-01",
      "2100-12",
      null,
      null,
    ]);
  });
  it("objectif de l'année à ce jour : la part attendue du mois en cours, restaurant par restaurant", () => {
    const rows = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`).flatMap((month) => [
      { month, establishmentId: "a", revenueHt: "1000" },
      { month, establishmentId: "b", revenueHt: "2000" },
    ]);
    const but = (shares?: Map<string, D>) => yearGoal(rows, ["a", "b"], 2026, "2026-02-14", shares).targetToDate;
    // Janvier 3 000 ; février : 14 jours sur 28 = 1 500, ou 40 % de 1 000 + 10 % de 2 000 = 600.
    expect(but()).toBe("4500.00");
    expect(
      but(
        new Map([
          ["a", new D("0.4")],
          ["b", new D("0.1")],
        ]),
      ),
    ).toBe("3600.00");
    // Part inconnue du restaurant b : rien d'attendu pour lui à ce jour.
    expect(but(new Map([["a", new D("0.4")]]))).toBe("3400.00");
  });
  it("amortissement : un bien sans prix, à 0 € ou sans durée ne compte pas ; 1 200 € sur 12 mois, gardé entier", () => {
    const bien = (amountHt: string | null, usefulLifeMonths: number | null) =>
      depreciationExpenses(
        [{ id: "b", establishmentId: "e", acquiredOn: "2026-01-01", amountHt, usefulLifeMonths, disposedOn: null }],
        { from: "2026-03-01", to: "2026-03-31" },
      );
    expect([bien(null, 12), bien("0", 12), bien("1200", null), bien("1200", 0)]).toEqual([[], [], [], []]);
    expect(bien("1200", 12)).toMatchObject([
      { amountHt: "1200.00", periodStart: "2026-01-01", periodEnd: "2026-12-31" },
    ]);
  });
  it("budget repris de l'an dernier : un nombre de jours nul, négatif ou à virgule est refusé", () => {
    const base = {
      revenueHt: "3000",
      covers: "100",
      chargesHt: null,
      food: null,
      beverage: null,
      payroll: null,
      days: 30,
    };
    for (const [jours, days] of [
      [0, 30],
      [31, 0],
      [1.5, 30],
      [31, 29.5],
    ] as const)
      expect(() => targetsFromBase({ ...base, days }, jours, "0")).toThrow("Nombre de jours invalide");
    // 3 000 € en 30 jours, 31 jours visés, + 10 % : 3 410 €.
    expect(targetsFromBase(base, 31, "10").revenueHt).toBe("3410.00");
    expect(targetsFromBase({ ...base, days: 1 }, 1, "0").revenueHt).toBe("3000.00");
  });
  it("inventaires donnés dans le désordre : la chaîne suit les dates", () => {
    const inv = (id: string, countDate: string): InventorySnapshot => ({
      id,
      establishmentId: "E1",
      countDate,
      byCategory: {},
    });
    const c = inventoryChain([inv("3", "2026-11-30"), inv("1", "2026-10-31"), inv("2", "2026-11-15")], {
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(c.chain?.map((i) => i.id)).toEqual(["1", "2", "3"]);
  });
  it("solde du relevé : deux opérations du même montant qui se compensent le même jour", () => {
    // 100 → 80 → 100 → 80 : trois lignes, le jour finit à 80.
    const jour = [
      { amount: "-20", balanceAfter: "80" },
      { amount: "20", balanceAfter: "100" },
      { amount: "-20", balanceAfter: "80" },
    ];
    expect(statementGap(jour, "80")).toBeNull();
    expect(statementGap(jour, "100")).toBe("-20.00");
  });
});

describe("achats : commandes, prix et résumé", () => {
  it("demande de prix : les frais de livraison s'ajoutent, et le moins cher l'emporte frais compris", () => {
    const f = (id: string, fixe: string | null, prix: string) => ({
      id,
      fee: fixe ? ({ mode: "fixed", fixed: fixe } as const) : ({ mode: "none" } as const),
      prices: new Map([["l1", prix]]),
      answered: true,
    });
    // 10 unités : a = 10 × 2 + 15 = 35 ; b = 10 × 3 = 30.
    const r = compareRfq([{ id: "l1", amount: "10", packSize: null }], [f("a", "15", "2"), f("b", null, "3")] as never);
    expect(r.suppliers.map((s) => s.totalHt.toFixed())).toEqual(["35.00", "30.00"]);
    expect(r.perLine!.bySupplier.map((s) => [s.linesHt.toFixed(), s.feeHt.toFixed(), s.totalHt.toFixed()])).toEqual([
      ["20.00", "15.00", "35.00"],
    ]);
    expect(r.recommended!.totalHt.toFixed()).toBe("30.00");
  });
  it("validation d'une commande : au-delà du budget seulement, et jamais sans budget", () => {
    const m = (v: string) => Money.of(v);
    expect(needsApproval(m("100"), m("60"), m("40"))).toBe(false);
    expect(needsApproval(m("100"), m("60"), m("40.01"))).toBe(true);
    expect([needsApproval(null, m("60"), m("400")), needsApproval(m("0"), m("60"), m("400"))]).toEqual([false, false]);
    expect(needsApproval(m("0.50"), m("0"), m("0.60"))).toBe(true);
  });
  it("besoin exactement couvert par le stock : rien à commander", () => {
    const besoin = (stock: string) =>
      itemNeed({
        consumption: new D(10),
        stock: new D(stock),
        incoming: new D(0),
        minStock: null,
        targetStock: null,
        packSize: new D(6),
      });
    expect(besoin("10")).toMatchObject({ packs: null, basis: "prevision" });
    expect(besoin("10").units!.toFixed()).toBe("0");
    expect(besoin("9.5").packs!.toFixed()).toBe("1");
  });
  it("colis inchangé : les colis saisis sont gardés ; colis changé : même quantité, arrondie au-dessus", () => {
    const ligne = { packs: "1.5", packSize: "12", quantity: "18" };
    expect(amountInCurrentPack(ligne, "12").toFixed()).toBe("1.5");
    expect(amountInCurrentPack(ligne, "10").toFixed()).toBe("2");
    expect(amountInCurrentPack(ligne, null).toFixed()).toBe("18");
  });
  it("ligne de facture sans quantité : prix gardé si l'unité se convertit, sinon la raison", () => {
    const prix = (unit: string | null) =>
      priceInStockUnit(
        { label: "Beurre", reference: null, quantity: null, unit, unitPriceHt: "8", lineHt: null } as never,
        {
          unit: "kg",
          packSize: null,
        },
      );
    expect(prix("kg")).toEqual({ quantity: "1", unitPriceHt: "8" });
    expect(prix("botte")).toMatchObject({ quantity: null, unitPriceHt: null });
  });
  it("résumé du lundi : huit hausses de prix, puis le nombre des autres", () => {
    const texte = (n: number) =>
      weeklyDigestText(
        {
          organizationName: "Exemple",
          week: { from: "2026-12-07", to: "2026-12-13" },
          establishments: [],
          supplierGaps: [],
          priceRises: Array.from({ length: n }, (_, i) => ({
            establishmentName: "Resto",
            itemName: `Produit ${i + 1}`,
            pct: "12.5",
            supplier: null,
          })),
          credits: null,
          link: null,
        },
        "Léa",
      ).text;
    expect(texte(8)).toContain("- Produit 8 : +12,5 % (Resto)");
    expect(texte(8)).not.toMatch(/- et /);
    expect(texte(10)).not.toContain("Produit 9");
    expect(texte(10)).toContain("- et 2 autres.");
  });
  it("saisie gardée sur l'appareil : relue si chaque champ a un nom et une valeur, sinon ignorée", () => {
    expect(readKeptForm('{"account":"u1","fields":[["a","1"]]}')).toEqual({ account: "u1", fields: [["a", "1"]] });
    for (const abime of ['{"fields":[["a",1]]}', '{"fields":[[1,"a"]]}', '{"fields":["ab"]}', "{"])
      expect(readKeptForm(abime)).toBeNull();
  });
});

describe("HACCP : textes", () => {
  it("liste raccourcie : « 1 autre », « 2 autres », jamais un nom coupé", () => {
    expect(listeCourte(["Lot A", "Lot B", "Lot C"])).toBe("Lot A, Lot B, Lot C");
    expect(listeCourte(["Lot A", "Lot B", "Lot C"], 18)).toBe("Lot A et 2 autres");
    expect(listeCourte(["Lot A", "Lot B", "Lot C"], 19)).toBe("Lot A, Lot B, Lot C");
    expect(listeCourte(["A", "B", "Lot très long"], 15)).toBe("A, B et 1 autre");
    expect(listeCourte(["Lot très long", "B"], 10)).toBe("2 au total");
  });
  it("preuve de formation à l'hygiène : celle du code, sinon la première", () => {
    expect(hygieneProofOf("diplome").code).toBe("diplome");
    expect(hygieneProofOf("experience").code).toBe("experience");
    expect(hygieneProofOf("inconnu").hours).toBe("14");
  });
});

describe("alertes et phrases du responsable", () => {
  it("explication du bénéfice : marchandises et salaires cumulés au-delà du repère", () => {
    const f = (value: string | null) => ({ value }) as Figure;
    const phrases = (costOfGoods: string, payroll: string) =>
      explainProfit({
        total: {
          revenueHt: f("10000"),
          costOfGoods: f(costOfGoods),
          payroll: f(payroll),
          otherCharges: f("0"),
          profitBeforeTax: f("1000"),
          tax: f("0"),
          profitAfterTax: f("1000"),
          netMargin: f(null),
        } satisfies ProfitLine,
      })
        .map((x) => x.text.replace(/\s/g, " "))
        .filter((t) => t.startsWith("Marchandises + salaires"));
    // (4 000 + 4 000) ÷ 10 000 = 80 %.
    expect(phrases("4000", "4000")[0]).toContain("80,0 % du CA");
    expect(phrases("2000", "2000")).toEqual([]);
  });
  it("trésorerie : TVA à 7 jours, seuil à 13 jours, retards à partir de 3 jours", () => {
    const sujets = (tva: string, seuil: string, retard: number) =>
      treasuryAlertsToSend(
        {
          today: "2026-12-10",
          breach: { date: seuil },
          due: [{ kind: "tva", date: tva, overdue: false, ref: null }],
        },
        [{ id: "f", daysLate: retard }],
      ).map((x) => x.topic);
    expect(sujets("2026-12-17", "2026-12-23", 3)).toEqual(["seuil", "tva", "fournisseur"]);
    expect(sujets("2026-12-18", "2026-12-24", 2)).toEqual([]);
  });
  it("mercuriale reçue : sans prix lu, jamais appliquée ; 30 % d'écart passe, au-delà attend", () => {
    const ligne = { status: "modifie", itemId: "i", newPrice: "2", variation: "30", trusted: true };
    expect(autoDecision(ligne)).toBe("appliquer");
    expect(autoDecision({ ...ligne, variation: "-30.1" })).toBe("ecart");
    expect(autoDecision({ ...ligne, newPrice: null })).toBe("prix_illisible");
    expect(autoDecision({ ...ligne, status: "prix_illisible" })).toBe("prix_illisible");
    expect(autoDecision({ ...ligne, itemId: null })).toBe("non_reconnu");
  });
  it("dossier de contrôle : le nom de l'organisme choisi", () => {
    expect([packInspectorLabel("urssaf"), packInspectorLabel("inspection_travail"), packInspectorLabel("x")]).toEqual([
      "URSSAF",
      "Inspection du travail",
      "x",
    ]);
  });
});
