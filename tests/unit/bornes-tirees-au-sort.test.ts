/**
 * Bornes qu'une erreur glissée au hasard pouvait déplacer sans qu'aucun essai ne le voie (C12-321), quatrième partie.
 * Résultats attendus calculés à la main ; données fictives uniquement.
 */
import { describe, expect, it } from "vitest";
import { vatPeriods } from "@/lib/bank/cash-rules";
import { upcomingPurchases } from "@/lib/bank/habitual";
import { categorize } from "@/lib/bank/rules";
import { parseStatement } from "@/lib/bank/statement";
import { D, Money } from "@/lib/finance";
import type { Figure } from "@/lib/finance/data-status";
import { dishProfits } from "@/lib/finance/dish-profit";
import { parseObjectiveInput } from "@/lib/finance/planning-objectives";
import type { ProfitLine } from "@/lib/finance/profit";
import { potentialSaving } from "@/lib/finance/supplier-offers";
import { onShiftAt } from "@/lib/haccp/automation";
import { correctiveTextProblem, offlineCorrectiveText } from "@/lib/haccp/corrective-text";
import { MAX_LABEL_DAYS, labelDlc } from "@/lib/haccp/kitchen-labels";
import { nonConformLink } from "@/lib/haccp/non-conform";
import { PRINT_LINK_TTL_MS, createPrintToken, readPrintToken } from "@/lib/haccp/print-link";
import { invoiceDraftWorthKeeping, type InvoiceDraft } from "@/lib/purchasing/form-drafts";
import { unlikelyCounts } from "@/lib/stock/count-review";
import { gs1CheckDigit } from "@/lib/stock/barcode";
import { lireGs1 } from "@/lib/stock/gs1";
import { chooseDayMinutes, type DayShift } from "@/lib/team/day-hours";
import { isNightWorker } from "@/lib/team/holiday-rights";
import { missedOutShift } from "@/lib/team/missed-out";
import { splitWeekAcross } from "@/lib/team/payroll";
import { isoWeekNumber } from "@/lib/team/planning";
import { watchItems, type WatchEmployee } from "@/lib/team/rh";
import { amountInWords } from "@/lib/team/templates";

const plusJours = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

describe("banque", () => {
  it("TVA trimestrielle : trimestres civils entiers, échéance le 19 du mois suivant", () => {
    const t = (from: string, to: string) => vatPeriods("quarterly", 19, from, to);
    const t4 = { from: "2026-10-01", to: "2026-12-31", dueDate: "2027-01-19" };
    expect(t("2026-12-01", "2027-01-31")).toEqual([t4]);
    // Quel que soit le mois de départ, le découpage reste le même.
    expect(t("2027-01-19", "2027-01-19")).toEqual([t4]);
    expect(t("2027-01-20", "2027-04-18")).toEqual([]);
    expect(t("2027-02-01", "2027-04-30")).toEqual([{ from: "2027-01-01", to: "2027-03-31", dueDate: "2027-04-19" }]);
    expect(t("2027-03-01", "2027-04-30")).toEqual([{ from: "2027-01-01", to: "2027-03-31", dueDate: "2027-04-19" }]);
  });
  it("achats à venir : il faut quatre semaines entières de relevé", () => {
    const achats = (semaines: number) =>
      upcomingPurchases(
        Array.from({ length: semaines * 7 }, (_, i) => ({
          date: plusJours("2026-12-28", -1 - i),
          amount: i % 7 === 3 ? "-700.00" : "10.00",
          category: i % 7 === 3 ? "fournisseurs" : "ventes",
        })) as never,
        [],
        "2026-12-28",
        "2027-01-10",
      );
    expect(achats(3)).toBeNull();
    expect(achats(4)).toMatchObject({ weekly: "700.00", weeks: 4 });
  });
  it("un mot court doit commencer un mot du libellé : « eau », pas « BUREAU »", () => {
    const regles = [{ keyword: "eau", direction: "out", category: "energie" }];
    expect(categorize("EAU DE PARIS", "-50", regles)).toBe("energie");
    expect(categorize("PRLV EAU DE PARIS", "-50", regles)).toBe("energie");
    expect(categorize("BUREAU VALLEE", "-50", regles)).toBeNull();
    expect(categorize("BUREAU EAU", "-50", regles)).toBe("energie");
  });
  it("relevé OFX : le solde de la banque sert s'il a un montant et une date", () => {
    const ofx = (ledger: string) =>
      parseStatement(
        "releve.ofx",
        `<OFX><STMTRS><CURDEF>EUR<BANKACCTFROM><ACCTID>1</BANKACCTFROM><BANKTRANLIST><DTSTART>20261201<DTEND>20261231<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261215<TRNAMT>-10.00<FITID>a<NAME>TEST</STMTTRN></BANKTRANLIST>${ledger}</STMTRS></OFX>`,
      ).closing;
    expect(ofx("<LEDGERBAL><BALAMT>90.00<DTASOF>20261231</LEDGERBAL>")).toEqual({
      date: "2026-12-31",
      balance: "90.0000",
    });
    for (const abime of [
      "",
      "<LEDGERBAL><BALAMT>90.00</LEDGERBAL>",
      "<LEDGERBAL><DTASOF>20261231</LEDGERBAL>",
      "<LEDGERBAL><BALAMT>90.00<DTASOF>20270101</LEDGERBAL>",
      "<LEDGERBAL><BALAMT>90.00<DTASOF>20261214</LEDGERBAL>",
    ])
      expect(ofx(abime) ?? null, abime).toBeNull();
  });
});

describe("finance", () => {
  const f = (value: string | null) => ({ value }) as Figure;
  it("bénéfice par plat : le plus rentable d'abord, les coûts inconnus à la fin par ordre alphabétique", () => {
    const periode: ProfitLine = {
      revenueHt: f("1000"),
      costOfGoods: f("300"),
      payroll: f("300"),
      otherCharges: f("100"),
      profitBeforeTax: f("300"),
      tax: f("45"),
      profitAfterTax: f("255"),
      netMargin: f(null),
    };
    const plat = (label: string, ca: string, cout: string | null) => ({
      key: label,
      label,
      group: "Plats",
      quantity: new D(3),
      revenueHt: Money.of(ca),
      unitCost: cout === null ? null : Money.of(cout),
    });
    const r = dishProfits(
      [plat("Tarte", "50", null), plat("Pâtes", "100", "5"), plat("Crème", "50", null), plat("Steak", "200", "10")],
      periode,
    );
    // Charges 40 % du CA, impôt 15 %. Steak : 200 − 30 − 80 = 90 → 76,50 ; par assiette 25,50.
    expect(r.rows.map((x) => [x.label, x.profitAfterTax, x.unitProfitAfterTax])).toEqual([
      ["Steak", "76.50", "25.50"],
      ["Pâtes", "38.25", "12.75"],
      ["Crème", null, null],
      ["Tarte", null, null],
    ]);
  });
  it("objectif saisi : un nombre positif, zéro refusé", () => {
    expect(["15 000", "25,5", "0,01", "0", "0,00", "-5", ""].map(parseObjectiveInput)).toEqual([
      "15000",
      "25.5",
      "0.01",
      null,
      null,
      null,
      null,
    ]);
  });
  it("économie possible : écart × quantité ; déjà au meilleur prix, 0 € et la phrase qui le dit", () => {
    const gain = (paye: string) =>
      potentialSaving({
        lastPaidNormalized: paye,
        best: "9.50",
        quantity12mInBase: "120",
        baseLabel: "HT / kg",
        firstPurchaseDate: "2025-12-28",
        today: "2026-12-28",
        isDemo: false,
      });
    // (10 − 9,50) × 120 = 60.
    expect(gain("10")).toMatchObject({ value: "60.00", reliability: "high" });
    expect(gain("9.50").value).toBe("0.00");
    expect(gain("9.50").warnings).toContain("Dernier prix payé déjà au niveau de la meilleure offre.");
    expect(gain("9.51")).toMatchObject({ value: "1.20" });
  });
});

describe("RH", () => {
  it("montants en toutes lettres : pluriel, tirets et cas particuliers", () => {
    const mots: Record<string, string> = {
      "0": "zéro euro",
      "1": "un euro",
      "1.01": "un euro et un centime",
      "2.02": "deux euros et deux centimes",
      "21": "vingt-et-un euros",
      "71": "soixante-et-onze euros",
      "80": "quatre-vingts euros",
      "81": "quatre-vingt-un euros",
      "91": "quatre-vingt-onze euros",
      "200": "deux-cents euros",
      "1080.50": "mille-quatre-vingts euros et cinquante centimes",
      "200000": "deux-cent-mille euros",
    };
    for (const [n, texte] of Object.entries(mots)) expect(amountInWords(new D(n)), n).toBe(texte);
  });
  it("numéro de semaine ISO autour du 1er janvier", () => {
    const attendu: Record<string, number> = {
      "2026-01-01": 1,
      "2026-12-27": 52,
      "2026-12-28": 53,
      "2027-01-03": 53,
      "2027-01-04": 1,
      "2027-06-30": 26,
      "2024-12-30": 1,
      "2023-01-01": 52,
      "2021-01-04": 1,
    };
    for (const [jour, n] of Object.entries(attendu)) expect(isoWeekNumber(jour), jour).toBe(n);
  });
  it("départ oublié : rappel une heure après la fin, jamais si le service suivant a commencé", () => {
    const s = (startTime: string, endTime: string) => ({ date: "2026-12-07", startTime, endTime });
    const midi = s("10:00", "14:00"),
      soir = s("18:00", "22:00");
    // Décembre : 14 h à Paris = 13 h UTC. Arrivée pointée à 10 h.
    const a = (h: string) => new Date(`2026-12-07T${h}:00Z`);
    const oubli = (h: string) => missedOutShift([midi, soir], a("09:00"), a(h));
    expect(oubli("13:59")).toBeNull();
    expect(oubli("14:00")).toEqual({ shift: midi, sameEvening: true });
    expect(oubli("16:00")?.sameEvening).toBe(true);
    expect(oubli("16:01")?.sameEvening).toBe(false);
    expect(oubli("16:59")?.shift).toBe(midi);
    // 18 h à Paris : le service du soir commence.
    expect(oubli("17:00")).toBeNull();
    expect(missedOutShift([midi], a("13:00"), a("20:00"))).toBeNull();
  });
  it("travail de nuit habituel : quatre semaines à deux nuits de 3 h sur les 13 dernières semaines", () => {
    const nuits = (premierLundi: string, semaines: number, nightMin = 180) =>
      Array.from({ length: semaines * 2 }, (_, i) => ({
        date: plusJours(premierLundi, Math.floor(i / 2) * 7 + (i % 2)),
        minutes: 420,
        nightMin,
      }));
    expect(isNightWorker(nuits("2026-11-02", 4), "2026-12-28")).toBe(true);
    expect(isNightWorker(nuits("2026-11-02", 3), "2026-12-28")).toBe(false);
    expect(isNightWorker(nuits("2026-11-02", 4, 179), "2026-12-28")).toBe(false);
    // 91 jours avant le 28 décembre : le 28 septembre compte encore, la semaine d'avant non.
    expect(isNightWorker(nuits("2026-09-28", 4), "2026-12-28")).toBe(true);
    expect(isNightWorker(nuits("2026-09-21", 4), "2026-12-28")).toBe(false);
    // Une seule nuit le premier jour de la fenêtre : la semaine n'a ses deux nuits que si ce jour compte.
    expect(isNightWorker(nuits("2026-09-28", 4).slice(1), "2026-12-28")).toBe(true);
  });
  it("même jour dans deux restaurants : le reste d'arrondi va à celui qui a le plus d'heures", () => {
    // 35 h du lundi au jeudi, puis vendredi 101 min : b 60, a 41. Majorées : 101 min, 41 × 101 ÷ 101 = 41 et 60.
    const semaine = ["07", "08", "09", "10"].map((d) => ({
      date: `2026-12-${d}`,
      establishmentId: "a",
      minutes: 525,
    }));
    const partage = splitWeekAcross(
      [
        ...semaine,
        { date: "2026-12-11", establishmentId: "a", minutes: 41 },
        { date: "2026-12-11", establishmentId: "b", minutes: 60 },
      ],
      2100,
    );
    expect([partage.get("a")!.ot10, partage.get("b")!.ot10]).toEqual([41, 60]);
  });
  it("journée en partie validée : signalée seulement s'il reste un service à valider", () => {
    const s = (startTime: string, endTime: string, validee: boolean): DayShift => ({
      startTime,
      endTime,
      breakMinutes: 0,
      actualStart: validee ? startTime : null,
      actualEnd: validee ? endTime : null,
      actualBreakMinutes: validee ? 0 : null,
      noShow: false,
      validatedAt: validee ? new Date("2026-12-07T23:00:00Z") : null,
    });
    const jour = (...shifts: DayShift[]) => chooseDayMinutes(shifts, [], { plannedFallback: "any" });
    expect(jour(s("10:00", "14:00", true), s("18:00", "22:00", false))).toMatchObject({ partial: true, minutes: 480 });
    expect(jour(s("10:00", "14:00", false))).toMatchObject({ partial: false, method: "planning" });
    expect(jour(s("10:00", "14:00", true))).toMatchObject({ partial: false, method: "validated", minutes: 240 });
    expect(jour()).toMatchObject({ partial: false, minutes: 0, method: null });
  });
  it("à faire : visite d'un mineur avant l'embauche, bande d'heures urgente dès le 15 décembre", () => {
    const lea: WatchEmployee = {
      id: "e1",
      name: "Léa Fictive",
      position: null,
      contract: { kind: "cdi", startDate: "2026-01-01", endDate: null, trialEndDate: null },
      hiredOn: "2026-01-01",
      dpaeMissing: false,
      workPermitExpiry: null,
      medicalVisitDate: "2026-01-01",
      medicalVisitNextDue: null,
      pendingSignatures: 0,
      cpPrevBalance: null,
      bankYearEnd: null,
    };
    const liste = (o: Partial<WatchEmployee>, today: string) =>
      watchItems([{ ...lea, ...o }], today, { sensitive: true, yearEndBank: true });
    expect(
      liste({ minorStartsOn: "2027-01-10" }, "2026-12-20").find((x) => x.key === "visite-mineur-e1")?.detail,
    ).toContain("avant le premier jour, le 10/01/2027");
    expect(liste({}, "2026-12-20").some((x) => x.key.startsWith("visite-mineur"))).toBe(false);
    const bande = (minutes: number, today: string) =>
      liste({ bankYearEnd: minutes }, today).find((x) => x.key === "bande");
    expect(bande(30, "2026-12-14")?.severity).toBe("bleu");
    expect(bande(-30, "2026-12-15")?.severity).toBe("orange");
    expect(bande(29, "2026-12-15")).toBeUndefined();
  });
});

describe("HACCP", () => {
  it("action corrective hors ligne : gardée si elle dit quelque chose, sinon « à préciser »", () => {
    expect(offlineCorrectiveText(" produits jetés, frigo réglé ")).toBe("produits jetés, frigo réglé");
    expect(offlineCorrectiveText("ok")).toBe("« ok » : à préciser (saisi sans réseau)");
    expect(offlineCorrectiveText(null)).toBe("Action non indiquée : à préciser (saisi sans réseau)");
    expect(correctiveTextProblem("porte fermée")).toBeNull();
  });
  it("date limite d'une étiquette : 0 jour permis, 90 au plus, jamais un nombre à virgule", () => {
    const dlc = (days: number | null) =>
      labelDlc({ kind: "preparation" as never, day: "2026-12-28", days })?.dlc ?? null;
    expect([dlc(0), dlc(3), dlc(MAX_LABEL_DAYS)]).toEqual(["2026-12-28", "2026-12-31", "2027-03-28"]);
    expect([dlc(null), dlc(-1), dlc(1.5), dlc(MAX_LABEL_DAYS + 1)]).toEqual([null, null, null, null]);
  });
  it("non-conformités : sept journées, aujourd'hui compris (C01-426), page du bon registre", () => {
    expect(nonConformLink({ temperatures: 0 }, "e", "2026-12-28")).toBeNull();
    expect(nonConformLink({ temperatures: 2 }, "e", "2026-12-28")).toEqual({
      total: 2,
      hint: "Relevés 2",
      href: "/haccp/temperatures?e=e&from=2026-12-22&to=2026-12-28&nc=1",
    });
    expect(nonConformLink({ huiles: 1, temperatures: 2 }, "e", "2026-12-28")).toMatchObject({
      total: 3,
      href: "/haccp/historique?e=e&from=2026-12-22&to=2026-12-28&m=temperatures&nc=1",
    });
  });
  it("présent à cette heure : début et fin compris, service de nuit aussi", () => {
    const la = (start: string, end: string, h: string) => onShiftAt({ start, end }, h);
    expect(["09:59", "10:00", "14:00", "14:01"].map((h) => la("10:00", "14:00", h))).toEqual([
      false,
      true,
      true,
      false,
    ]);
    expect(["17:59", "18:00", "02:00", "02:01"].map((h) => la("18:00", "02:00", h))).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });
  it("lien d'impression : valable dix minutes, plus une milliseconde après", () => {
    const env = { ALTAIR_ENCRYPTION_KEY: "ab".repeat(32) };
    const t0 = new Date("2026-12-28T10:00:00Z");
    const jeton = createPrintToken({ org: "o", ids: ["1", "2"] }, t0, env);
    const lu = (ms: number) => readPrintToken(jeton, new Date(t0.getTime() + ms), env);
    expect(lu(PRINT_LINK_TTL_MS)).toMatchObject({ org: "o", ids: ["1", "2"], copies: null });
    expect(lu(PRINT_LINK_TTL_MS + 1)).toBeNull();
    expect(readPrintToken(jeton, t0, { ALTAIR_ENCRYPTION_KEY: "cd".repeat(32) })).toBeNull();
  });
});

describe("achats et stocks", () => {
  it("brouillon de facture gardé dès qu'une seule ligne dit quelque chose", () => {
    const ligne = (label: string, unitPriceHt = "") => ({ label, unitPriceHt }) as InvoiceDraft["lines"][number];
    const garde = (numero: string, ...lines: InvoiceDraft["lines"]) =>
      invoiceDraftWorthKeeping({ supplierId: "", head: { invoiceNumber: numero }, lines });
    expect(garde("", ligne(""), ligne(" "))).toBe(false);
    expect(garde("", ligne("Beurre"), ligne(""))).toBe(true);
    expect(garde("", ligne("", "3"), ligne(""))).toBe(true);
    expect(garde("F-1")).toBe(true);
    expect(garde(" ")).toBe(false);
  });
  it("comptage peu probable : au moins trois fois le stock possible, jamais quand il est inconnu ou nul", () => {
    const douteux = (total: string | null, theoretical: string | null) =>
      unlikelyCounts([{ name: "Beurre", unit: "kg", total: total === null ? null : new D(total), theoretical }]).length;
    expect([douteux("30", "10"), douteux("29.9", "10"), douteux("0.6", "0.2")]).toEqual([1, 0, 1]);
    expect([douteux("30", "0"), douteux("30", null), douteux(null, "10"), douteux("30", "-1")]).toEqual([0, 0, 0, 0]);
  });
  it("étiquette GS1 : production, DLC, lot ; un jour qui n'existe pas n'est pas rendu", () => {
    const corps = "1312345678901";
    const gtin = corps + gs1CheckDigit(corps);
    const lue = (reste: string) => lireGs1(`]C101${gtin}${reste}`);
    expect(lue("1126120117270115" + "10LOT7")).toMatchObject({ dlc: "2027-01-15", lot: "LOT7" });
    expect(lue("17270200")?.dlc).toBe("2027-02-28");
    expect(lue("17270229")).toMatchObject({ dlc: null });
    expect(lue("17271301")).toMatchObject({ dlc: null });
    // Référence complémentaire (241) : 30 caractères au plus, puis un séparateur.
    expect(lue(`241${"A".repeat(30)}\u001d10LOT8`)).toMatchObject({ lot: "LOT8" });
    expect(lue(`241${"A".repeat(31)}\u001d10LOT8`)).toBeNull();
  });
});
