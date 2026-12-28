/**
 * Calculs où une erreur glissée au hasard passait inaperçue de tous les essais (C12-321, note CA12 du contre-audit).
 * Résultats attendus calculés à la main.
 */
import { describe, expect, it } from "vitest";
import { computeSalesDetail, D } from "@/lib/finance";
import { claimablePriceGap, unitPriceGap } from "@/lib/finance/document-match";
import type { DetailLineInput } from "@/lib/finance/sales-detail";
import { hcrHolidays, holidayYears } from "@/lib/team/holiday-rights";
import { mondayOf, type PlannedShift } from "@/lib/team/planning";
import { rankReplacements } from "@/lib/team/replacement";

describe("ventes : rotation des tables", () => {
  let n = 0;
  const ticket = (tableLabel: string, service: string): DetailLineInput => ({
    id: String(++n),
    establishmentId: "e1",
    businessDate: "2026-11-03",
    ticketRef: `T${n}`,
    amountHt: "10.00",
    amountTtc: "11.00",
    vatRate: "10",
    vatAmount: "1.00",
    paymentMethod: null,
    covers: null,
    status: "real_unvalidated",
    batchId: "b1",
    formatVersion: 2,
    service,
    tableLabel,
  });
  it("table 4 : 3 tickets sur 2 services, 1,5 ; toutes tables : 4 tickets sur 3 services occupés, 1,33", async () => {
    const d = await computeSalesDetail({
      period: { from: "2026-11-01", to: "2026-11-30" },
      previousPeriod: null,
      lines: [ticket("4", "Midi"), ticket("4", "Midi"), ticket("4", "Soir"), ticket("5", "Soir")],
      previousLines: null,
      withServerDetail: true,
      lastSyncAt: null,
      isDemo: false,
    });
    expect(d.tables.rows.map((r) => [r.label, r.rotation.value])).toEqual([
      ["4", "1.50"],
      ["5", "1.00"],
    ]);
    expect(d.tables.rotation.value).toBe("1.33");
  });
});

describe("achats : écart de prix unitaire", () => {
  const ecart = (paye: string, attendu: string, quantite: string | null, ligne: string | null = null) =>
    unitPriceGap(
      new D(paye),
      new D(attendu),
      quantite === null ? null : new D(quantite),
      ligne === null ? null : new D(ligne),
    ).toFixed();
  it("gobelet à 0,021 € facturé 0,024 € : 0,003 € d'écart dès 10 centimes sur la ligne, dans le bon sens", () => {
    expect(ecart("0.024", "0.021", "5000")).toBe("0.003");
    expect(ecart("0.021", "0.024", "5000")).toBe("-0.003");
    // 34 × 0,003 = 0,102 ; 33 × 0,003 = 0,099 : trop peu, les deux prix valent 0,02 €.
    expect(ecart("0.024", "0.021", "34")).toBe("0.003");
    expect(ecart("0.024", "0.021", "33")).toBe("0");
  });
  it("prix courant : au centime ; ligne au montant attendu, aucun écart", () => {
    expect(ecart("12.50", "12.35", "10")).toBe("0.15");
    expect(ecart("12.35", "12.50", "10")).toBe("-0.15");
    expect(ecart("1.33", "1.335", "3", "4.00")).toBe("0");
  });
});

describe("achats : écart de prix à réclamer", () => {
  const ecart = (facture: string, convenu: string, centimes: string, quantite: string) =>
    claimablePriceGap(new D(facture), new D(convenu), new D(centimes), new D(quantite)).toFixed();
  it("prix convenu à plus de deux décimales : l'écart réel dès qu'il change la ligne de plus d'un centime", () => {
    // Facturé 1,40, convenu 1,335 : 0,065 réel, 0,06 au centime. Une unité : un demi-centime d'écart, on garde 0,06.
    expect(ecart("1.40", "1.335", "0.06", "1")).toBe("0.06");
    expect(ecart("1.40", "1.335", "0.06", "2")).toBe("0.06");
    expect(ecart("1.40", "1.335", "0.06", "3")).toBe("0.065");
    expect(ecart("1.40", "1.335", "0.06", "500")).toBe("0.065");
  });
  it("facturé moins cher que convenu : l'écart reste négatif", () => {
    expect(ecart("1.30", "1.335", "-0.04", "500")).toBe("-0.035");
  });
});

describe("RH : ce qu'a été chaque jour férié", () => {
  const feries = hcrHolidays(2026).map((h) => h.date);
  const etats = (kinds: string[]) =>
    holidayYears({
      contracts: [{ kind: "cdi", startDate: "2020-01-01", endDate: null, weeklyHours: "39" }],
      absences: kinds.map((kind) => ({ date: feries[0]!, kind, part: "journee" })),
      worked: new Set<string>(),
      missed: new Set<string>(),
      plannedWeeks: new Set(feries.map(mondayOf)),
      today: "2026-12-28",
    }).current.days[0]!.state;
  it("noté férié : chômé et payé, même avec un congé le même jour", () => {
    expect(etats(["ferie"])).toBe("chome");
    expect(etats(["conge_paye", "ferie"])).toBe("chome");
  });
  it("congé ou repos : tombé sur un repos ; maladie : en absence, même à côté d'un congé", () => {
    expect(etats(["conge_paye"])).toBe("repos");
    expect(etats(["maladie"])).toBe("absent");
    expect(etats(["conge_paye", "maladie"])).toBe("absent");
    expect(etats([])).toBe("repos");
  });
});

describe("planning : heures de la semaine d'un remplaçant", () => {
  const service = (employeeId: string, date: string, startTime: string, endTime: string): PlannedShift => ({
    id: `${employeeId}${date}`,
    employeeId,
    team: "Salle",
    date,
    startTime,
    endTime,
    breakMinutes: 0,
  });
  it("du lundi au dimanche compris ; ni la veille, ni le lundi suivant", () => {
    const [r] = rankReplacements(
      service("absent", "2027-01-06", "10:00", "14:00"),
      "2027-01-04",
      [{ id: "r", name: "R", team: "Salle", opts: {} }],
      [
        service("r", "2027-01-03", "10:00", "11:00"),
        service("r", "2027-01-04", "10:00", "12:00"),
        service("r", "2027-01-10", "10:00", "13:00"),
        service("r", "2027-01-11", "10:00", "17:00"),
      ],
      [],
    );
    expect(r!.weekMinutes).toBe(5 * 60);
  });
});
