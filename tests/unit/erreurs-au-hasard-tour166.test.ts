/** Endroits où une erreur glissée au hasard n'était vue par aucun essai (tour 166). Données fictives, résultats calculés à la main. */
import { describe, expect, it } from "vitest";
import {
  buildTickets,
  computePayrollTracking,
  computeRevenueForecast,
  computeSalesDetail,
  computeSalesMetrics,
  computeShiftCostStrip,
  type DetailLineInput,
} from "@/lib/finance";
import { D } from "@/lib/finance/decimal";
import type { Figure } from "@/lib/finance/data-status";
import { figureChange } from "@/lib/finance/compare";
import { claimablePriceGap } from "@/lib/finance/document-match";
import { simulate } from "@/lib/finance/forecast";
import { bookedPayroll } from "@/lib/finance/rh-payroll";
import { keepSensorReading } from "@/lib/haccp/automation";
import { lateMinutes } from "@/lib/haccp/offline-time";
import { personnelHint, type PersonnelStatus } from "@/lib/haccp/personnel";
import { dashboardPeriods } from "@/lib/purchasing/dashboard";
import { priceInItemUnit } from "@/lib/purchasing/file-unit";
import { newProductFromCount } from "@/lib/purchasing/imported-stock";
import { orderHabits } from "@/lib/purchasing/order-habits";
import { priceImportMessage } from "@/lib/purchasing/price-import-message";
import { dlcDuRegistre } from "@/lib/purchasing/reception-registre";
import { invoiceLineMatcher } from "@/lib/stock/invoice-line-pricing";
import { weekdayOf } from "@/lib/team/auto-planning-habitudes";
import { buildSessions } from "@/lib/team/clock";
import { chooseDayMinutes, dayNightMinutes, type DayShift } from "@/lib/team/day-hours";
import { dpaeXmlCheck, type DpaeXmlInput } from "@/lib/team/dpae-xml";
import { changeSince } from "@/lib/team/grid-memory";
import { shiftsWithoutBreak } from "@/lib/team/heures-legales";
import { categoryLabel } from "@/lib/team/hr";
import { defaultCloseMonth } from "@/lib/team/month-close";
import { addDays } from "@/lib/team/planning";
import { returnVisitDue } from "@/lib/team/return-visit";
import { watchItems, type WatchEmployee } from "@/lib/team/rh";

let n = 0;
const vente = (over: Partial<DetailLineInput>): DetailLineInput => ({
  id: `l${++n}`,
  establishmentId: "E1",
  businessDate: "2026-11-02",
  ticketRef: `T${n}`,
  amountHt: "100.00",
  vatRate: "0.1000",
  vatAmount: "10.00",
  amountTtc: "110.00",
  covers: null,
  paymentMethod: null,
  status: "real_unvalidated",
  batchId: "b",
  formatVersion: 2,
  ...over,
});
const nov = { from: "2026-11-01", to: "2026-11-30" };

describe("ventes", () => {
  it("affluence : le créneau le plus fort est gardé, même suivi d'un plus faible", async () => {
    const d = await computeSalesDetail({
      period: nov,
      lines: [
        vente({ soldTime: "12:30:00", amountHt: "300.00" }),
        vente({ soldTime: "19:30:00", amountHt: "120.00" }),
        vente({ soldTime: "20:30:00", amountHt: "200.00" }),
      ],
      lastSyncAt: null,
      isDemo: false,
    });
    expect(Number(d.heatmap.max)).toBe(300);
  });
  it("ticket : heure affichée en heures et minutes", () => {
    expect(buildTickets([vente({ soldTime: "12:30:45" })])[0]!.lines[0]!.soldTime).toBe("12:30");
  });
  it("répartition : aucune part affichée quand une catégorie est négative", () => {
    const parts = (retour: string) =>
      computeSalesMetrics({
        period: nov,
        sales: [
          vente({ category: "Plats", amountHt: "100.00" }),
          vente({ category: "Vins", amountHt: retour }),
        ] as never,
        payments: [],
        lastSyncAt: null,
        isDemo: false,
      }).byCategory.rows.map((r) => r.sharePct.value);
    expect(parts("25.00").map(Number)).toEqual([80, 20]);
    expect(parts("-10.00")).toEqual([null, null]);
  });
});

describe("finance", () => {
  it("écart de prix à réclamer : au dix-millième d'euro", () => {
    // 1,46346 − 1,34 = 0,12346 ; l'écart au centime (0,12) se tromperait de 0,35 € sur 100 unités.
    const e = claimablePriceGap(new D("1.46346"), new D("1.34"), new D("0.12"), new D("100"));
    expect(e.toFixed()).toBe("0.1235");
  });
  it("évolution d'un taux : moins de 0,05 point ne se lit pas « + 0,0 »", () => {
    const taux = (value: string) => ({ label: "Taux", unit: "percent", value }) as Figure;
    expect(figureChange(taux("30.04"), taux("30.00")).text).toBe("0,0 pt");
    expect(figureChange(taux("30.06"), taux("30.00")).text).toBe("+0,1 pt");
  });
  it("simulation : fiabilité faible quand le résultat est connu, aucune sinon", () => {
    const s = (revenueHt: string | null) =>
      simulate(
        {
          period: nov,
          revenueHt,
          covers: 100,
          revenueStatus: "real_validated",
          chargesByCategory: [],
          lastSyncAt: null,
          isDemo: false,
        },
        { pricePct: "5" },
      ).lines.find((l) => l.key === "revenue")!.simulated.reliability;
    expect([s("1000"), s(null)]).toEqual(["low", "none"]);
  });
  it("paie déclarée : une charge du mois exact ne « déborde » pas de la période", () => {
    const paie = (periodStart: string) =>
      bookedPayroll([{ periodStart, periodEnd: nov.to, amountHt: "3000", status: "real_validated" }], nov, {
        computedAt: "2026-12-01T00:00:00Z",
        isDemo: false,
      }).warnings.join(" ");
    expect(paie("2026-11-01")).not.toContain("déborde");
    expect(paie("2026-10-31")).toContain("déborde");
  });
  it("suivi de la paie : heures non publiées, prévu moyen et réel fiable", () => {
    const h = (date: string, minutes: number) => ({
      establishmentId: "e",
      employeeId: "eva",
      team: "Salle",
      date,
      minutes,
      rate: "12",
    });
    const r = computePayrollTracking({
      period: { from: "2026-11-02", to: "2026-11-08" },
      today: "2026-11-08",
      planned: [
        { ...h("2026-11-02", 480), published: false },
        { ...h("2026-11-03", 120), published: false },
      ],
      actual: [
        { ...h("2026-11-02", 480), method: "validated" },
        { ...h("2026-11-03", 120), method: "validated" },
      ],
      versions: [],
      salesByDay: new Map(),
      threshold: null,
      pendingClock: 0,
      paidLeavePct: "0",
      isDemo: false,
      now: "2026-11-08T12:00:00.000Z",
    });
    expect(r.draftMinutes).toBe(600);
    expect(r.warnings.join(" ")).toContain("dans une semaine non publiée");
    expect([r.plannedGross.reliability, r.actualGross.reliability]).toEqual(["medium", "high"]);
  });
  it("coût des shifts : un seul jour sans budget suffit à prévenir", () => {
    const days = ["2026-11-02", "2026-11-03"];
    const avis = (connus: string[]) =>
      computeShiftCostStrip({
        days,
        shifts: [],
        establishmentId: "e",
        versions: [],
        employees: [],
        budgets: new Map(connus.map((d) => [d, { value: "1000", source: "jour" as const }])),
        minProductivity: "60",
        maxCostPct: null,
      }).warnings.join(" ");
    expect(avis(days)).not.toContain("budgétées manquantes");
    expect(avis([days[0]!])).toContain("budgétées manquantes");
  });
  it("prévision : l'avis de fermeture habituelle reste dit quand un autre restaurant est ouvert", () => {
    const jours = Array.from({ length: 60 }, (_, k) => addDays("2025-11-10", k));
    const vendu = (establishmentId: string, date: string) => ({
      establishmentId,
      date,
      amountHt: "100",
      status: "real_validated" as const,
      covers: null,
    });
    const f = computeRevenueForecast({
      period: { from: "2026-12-07", to: "2026-12-07" },
      establishmentIds: ["ferme", "ouvert"],
      // 0 = lundi : le premier restaurant n'a aucune vente ce jour-là.
      history: jours.flatMap((d) => [...(weekdayOf(d) === 0 ? [] : [vendu("ferme", d)]), vendu("ouvert", d)]),
      reservations: [],
      closures: [],
      lastSyncAt: null,
      isDemo: false,
      now: "2026-12-05T10:00:00.000Z",
    });
    expect(f.days[0]!.revenue.value).toBe("100.00");
    expect(f.days[0]!.revenue.warnings.join(" ")).toContain("Aucune vente le lundi");
  });
});

describe("achats et stock", () => {
  it("habitude de commande : entre deux quantités, le milieu", () => {
    const ligne = (day: string, quantity: string) => ({
      itemId: "i",
      supplierId: "f",
      day,
      quantity,
      packs: null,
      packSize: null,
    });
    const h = orderHabits([ligne("2026-11-02", "4"), ligne("2026-11-09", "8")], "2026-11-10");
    expect(Number(h[0]!.usual)).toBe(6);
  });
  it("deux produits au même nom : la ligne de facture est à confirmer, jamais liée au hasard", () => {
    const item = (id: string) => ({
      id,
      name: "Tomate grappe",
      unit: "kg",
      packSize: null,
      aliases: [],
      references: [],
    });
    const ligne = { label: "Tomate grappe" } as never;
    expect(invoiceLineMatcher([item("a")], new Map())(ligne, null)).toMatchObject({ kind: "lie", itemId: "a" });
    expect(invoiceLineMatcher([item("a"), item("b")], new Map())(ligne, null)).toMatchObject({
      kind: "a_confirmer",
      suggestions: [{ itemId: "a" }, { itemId: "b" }],
    });
  });
  it("mercuriale : TVA dite mise à jour dès qu'il y en a une", () => {
    const r = { applied: 3, outdated: 0, strongIncreases: 0, vatSet: 1, created: 1, restored: 0 };
    expect(priceImportMessage(r, "10")).toContain("TVA mise à jour");
    expect(priceImportMessage({ ...r, vatSet: 0, created: 0 }, "10")).not.toContain("TVA");
  });
  it("tableau des achats : la lecture commence au 1er janvier de l'an dernier", () => {
    expect(dashboardPeriods("2026-12-28").from).toBe("2025-01-01");
    // En janvier, le premier des douze mois est plus ancien que la semaine de l'an dernier.
    expect(dashboardPeriods("2027-01-04").from).toBe("2026-01-01");
  });
  it("inventaire importé sans prix : quantité au kilo, prix laissé vide", () => {
    expect(newProductFromCount("500", "g", null)).toEqual({
      quantity: "0.5",
      unit: "kg",
      price: null,
      note: "Compté en kg.",
    });
  });
  it("prix de deux fûts de 30 litres : 180 € font 3 € le litre", () => {
    const biere = { name: "Bière blonde", unit: "L", packSize: "30", packLabel: "Fût" };
    expect(priceInItemUnit("180", "2 fûts", biere, "3")).toEqual({ price: "3", doubt: false });
  });
  it("produit à consommer de préférence avant aujourd'hui : la date va au registre, pas celle d'hier", () => {
    const f = (date: string) =>
      new Map([
        ["rd:l", date],
        ["rk:l", "ddm"],
      ]);
    expect([f("2026-11-10"), f("2026-11-09")].map((x) => dlcDuRegistre(x, "l", "2026-11-10"))).toEqual([
      "2026-11-10",
      null,
    ]);
  });
});

describe("hygiène", () => {
  it("personnel : attestations manquantes dites avant « règles signées »", () => {
    const s = { staff: 3, trained: 2, missingTraining: false, renewals: [], toSign: [] } as unknown as PersonnelStatus;
    expect(personnelHint({ ...s, withoutProof: 2 })).toBe("2 attestations à photographier");
    expect(personnelHint({ ...s, withoutProof: 0 })).toBe("2 formés, règles signées");
  });
  it("sonde : une mesure hors plage est toujours gardée, une bonne une fois par intervalle", () => {
    const at = new Date("2026-11-10T10:01:00Z");
    const garde = (conform: boolean) =>
      keepSensorReading({
        conform,
        at,
        keepEveryMinutes: 60,
        lastKept: { at: new Date("2026-11-10T10:00:00Z"), conform: true },
      });
    expect([garde(false), garde(true)]).toEqual([true, false]);
  });
  it("relevé reçu avant l'heure déclarée : aucun retard", () => {
    expect(lateMinutes("2026-11-10T10:05:00Z", "2026-11-10T10:00:00Z")).toBe(0);
    expect(lateMinutes("2026-11-10T10:00:00Z", "2026-11-10T10:05:59Z")).toBe(5);
  });
});

describe("équipe", () => {
  const p = (kind: "in" | "out" | "break_start" | "break_end", heure: string) => ({
    kind,
    at: new Date(`2026-11-10T${heure}Z`),
  });
  it("pause ouverte et fermée à la même seconde : zéro minute", () => {
    const s = buildSessions([
      p("in", "09:00:00"),
      p("break_start", "11:00:00"),
      p("break_end", "11:00:00"),
      p("out", "13:00:00"),
    ]).sessions[0]!;
    expect([s.breakMinutes, s.workedMinutes]).toEqual([0, 240]);
  });
  it("heures de nuit : une arrivée à 22 h 00 et 30 secondes ne perd pas sa première minute", () => {
    // Paris : 21:00:30Z = 22 h 00 min 30 s.
    const e = [p("in", "21:00:30"), p("out", "22:00:30")].map((x) => ({ ...x, status: "ok" }));
    expect(dayNightMinutes([], e, chooseDayMinutes([], e, { plannedFallback: "any" }))).toBe(60);
  });
  it("services collés de part et d'autre de minuit : 7 h sans pause font une seule alerte", () => {
    const s = (startTime: string, endTime: string, actualStart: string, actualEnd: string): DayShift => ({
      startTime,
      endTime,
      breakMinutes: 0,
      actualStart,
      actualEnd,
      actualBreakMinutes: 0,
      noShow: false,
      validatedAt: new Date("2026-11-11T08:00:00Z"),
    });
    // Le second service, prévu à 23 h, a commencé en réalité à minuit : le lendemain.
    const soir = [s("20:00", "00:00", "20:00", "00:00"), s("23:00", "03:00", "00:00", "03:00")];
    expect(shiftsWithoutBreak(null, "2026-11-10", soir, [], "validated")).toBe(1);
    expect(shiftsWithoutBreak(null, "2026-11-10", soir.slice(1), [], "validated")).toBe(0);
  });
  it("visite de reprise : 60 jours d'arrêt maladie à la suite, même après un arrêt plus ancien", () => {
    const arret = (debut: string, jours: number) =>
      Array.from({ length: jours }, (_, k) => ({ date: addDays(debut, k), kind: "maladie", part: "journee" }));
    const due = (jours: number, avant: ReturnType<typeof arret> = []) =>
      returnVisitDue([...avant, ...arret("2026-09-01", jours)] as never, {
        today: addDays("2026-09-01", jours),
        since: "2020-01-01",
        lastVisit: null,
        nextVisit: null,
      });
    // 60 jours à partir du 1er septembre : jusqu'au 30 octobre, retour le 31, visite avant le 8 novembre.
    const attendu = { returnOn: "2026-10-31", before: "2026-11-08" };
    expect(due(60)).toEqual(attendu);
    expect(due(60, arret("2026-03-01", 5))).toEqual(attendu);
    expect(due(59)).toBeNull();
  });
  it("période d'essai prolongée : « 2 jours d'absence compris »", () => {
    const e = {
      id: "e1",
      name: "Salarié Fictif",
      position: null,
      contract: { kind: "cdi", startDate: "2026-09-01", endDate: null, trialEndDate: "2026-11-01" },
      hiredOn: "2026-09-01",
      dpaeMissing: false,
      workPermitExpiry: null,
      medicalVisitDate: "2026-09-02",
      medicalVisitNextDue: null,
      pendingSignatures: 0,
      cpPrevBalance: null,
      bankYearEnd: null,
    } as unknown as WatchEmployee;
    const texte = (days: number) =>
      watchItems([{ ...e, trialExtended: { end: "2026-11-03", days } as never }], "2026-11-02", {
        sensitive: true,
        yearEndBank: false,
      }).find((x) => x.key === "essai-e1")!.detail;
    expect(texte(2)).toContain("2 jours d'absence compris");
    expect(texte(1)).toContain("1 jour d'absence compris");
  });
  it("mois à clôturer : le précédent jusqu'au 10, le mois en cours dès le 11", () => {
    expect(["2026-11-10", "2026-11-11", "2027-01-05"].map(defaultCloseMonth)).toEqual([
      "2026-10",
      "2026-11",
      "2026-12",
    ]);
  });
  it("jour de la semaine : lundi = 0, dimanche = 6 ; catégorie du contrat en toutes lettres", () => {
    expect([weekdayOf("2026-11-02"), weekdayOf("2026-11-08")]).toEqual([0, 6]);
    expect([categoryLabel("agent_maitrise"), categoryLabel("autre")]).toEqual(["Agent de maîtrise", "autre"]);
  });
  it("annuler sur le planning : valable jusqu'à la dernière milliseconde, pas après", () => {
    const photo = { before: new Map(), shown: "e|s", until: 1000 };
    expect(changeSince(photo, "e|s", new Map(), 1000)).toBeNull();
    expect(changeSince(photo, "e|s", new Map(), 1001)).toBe("perime");
    expect(changeSince(photo, "autre|s", new Map(), 0)).toBe("perime");
  });
  it("déclaration d'embauche : commune de naissance obligatoire", () => {
    const champs = (birthPlace: string | null) =>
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
            birthPlace,
            birthDepartment: "69",
          },
          contract: {
            nature: "CDI",
            startDate: "2026-12-14",
            hireTime: "09:30",
            endDate: null,
            healthServiceCode: "123",
            trialDays: 60,
          },
        } as DpaeXmlInput,
        "2026-12-10",
      ).map((a) => a.field);
    expect([champs("Lyon"), champs(null), champs("  ")].map((c) => c.includes("birthPlace"))).toEqual([
      false,
      true,
      true,
    ]);
  });
});
