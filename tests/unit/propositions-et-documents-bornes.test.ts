import { describe, expect, it } from "vitest";
import { yearGoal } from "@/lib/finance/budget-year";
import { mappingAt } from "@/lib/finance/recipe-versions";
import { potentialSaving } from "@/lib/finance/supplier-offers";
import { computePayrollTracking, type PlannedRow } from "@/lib/finance";
import { equipmentKindLabel, receptionCategoryLabel } from "@/lib/haccp/rules";
import { sameCart, resteApresEnvoi, typedQuantity } from "@/lib/purchasing/cart-sync";
import { francoOf, lineFrancoQuantity } from "@/lib/purchasing/franco";
import { habitsFromGroups } from "@/lib/purchasing/order-habits";
import { looksLikePriceList } from "@/lib/purchasing/price-list-inbox";
import { filterStock } from "@/lib/purchasing/stock-filter";
import { noPriceKnown, unpricedInTotal } from "@/lib/purchasing/unpriced-note";
import { proposePlanning, type AutoPlanningInput } from "@/lib/team/auto-planning";
import { readShownAvailability, shownAvailability } from "@/lib/team/availability";
import { holidayYears } from "@/lib/team/holiday-rights";
import { packGaps } from "@/lib/team/inspection-pack";
import { internshipWarnings } from "@/lib/team/internships";
import { belowSmic } from "@/lib/team/minimum-wage";
import { jobCell } from "@/lib/team/register-csv";
import { effectiveTrialEnd, renewedTrialEnd, trialLength } from "@/lib/team/templates";

/** Planning proposé, documents et achats : attendus calculés à la main (chantier 12, tour 162). Données fictives. */
describe("planning proposé", () => {
  const MON = "2026-12-07"; // lundi
  const shift = (team: string, date: string, startTime = "10:00") => ({
    employeeId: null,
    team,
    date,
    startTime,
    endTime: startTime === "10:00" ? "15:00" : "23:00",
    breakMinutes: 0,
    tag: null,
  });
  const person = (id: string, contractMinutes: number | null) => ({
    id,
    name: id,
    team: "Salle",
    contractMinutes,
    activeDays: [MON],
  });
  const run = (o: Partial<AutoPlanningInput>) =>
    proposePlanning({
      monday: MON,
      days: [{ date: MON, forecastHt: null, closed: false, labels: [] }],
      targetProductivityHt: null,
      historyRevenueHt: null,
      history: [shift("Salle", "2026-11-30")],
      historyWeeks: 1,
      employees: [],
      existing: [],
      previousDay: [],
      absences: [],
      ...o,
    } as AutoPlanningInput);
  it("contrat rempli à la minute près : dans le contrat ; une minute de moins, au-delà", async () => {
    const exact = await run({ employees: [person("Ana", 300)] as never });
    expect(exact.shifts.map((s) => [s.employeeName, s.reason])).toEqual([["Ana", "heures de contrat disponibles"]]);
    expect(exact.warnings.some((w) => w.includes("au-delà du contrat"))).toBe(false);
    const over = await run({ employees: [person("Ana", 299)] as never });
    expect(over.shifts[0]!.reason).toMatch(/^au-delà de son contrat/);
    expect(over.warnings.filter((w) => w.includes("au-delà du contrat"))).toHaveLength(1);
  });
  it("à égalité, l'ordre des noms ; une durée inconnue ne passe pas devant", async () => {
    const chosen = async (...l: ReturnType<typeof person>[]) =>
      (await run({ employees: l as never })).shifts[0]!.employeeName;
    expect(await chosen(person("Zoé", null), person("Ana", 0))).toBe("Ana");
    expect(await chosen(person("Ana", null), person("Zoé", 300))).toBe("Zoé");
  });
  it("sans historique : c'est dit, et rien n'est proposé", async () => {
    const said = (r: { warnings: string[] }) => r.warnings.some((w) => w.startsWith("Aucun shift sur les 8"));
    const empty = await run({ history: [] });
    expect([said(empty), empty.shifts.length, said(await run({}))]).toEqual([true, 0, false]);
  });
  it("une équipe venue une fois en huit semaines garde un shift, le sien", async () => {
    const mondays = Array.from({ length: 8 }, (_, i) =>
      new Date(Date.parse("2026-11-30") - i * 7 * 86_400_000).toISOString().slice(0, 10),
    );
    const r = await run({
      history: [...mondays.map((d) => shift("Salle", d)), shift("Cuisine", mondays[0]!, "18:00")] as never,
      historyWeeks: 8,
    });
    expect(r.shifts.map((s) => [s.team, s.startTime])).toEqual([
      ["Salle", "10:00"],
      ["Cuisine", "18:00"],
    ]);
  });
});

describe("équipe", () => {
  it("période d'essai : longueur, renouvellement et fin réelle", () => {
    expect([
      trialLength("2026-01-15", "2026-02-14"),
      trialLength("2026-01-15", "2026-03-14"),
      trialLength("2026-01-15", "2026-01-29"),
    ]).toEqual(["1 mois", "2 mois", "15 jours"]);
    expect(renewedTrialEnd("2026-01-15", "2026-02-14")).toBe("2026-03-14");
    expect(renewedTrialEnd("2026-01-15", "2026-01-29")).toBe("2026-02-13");
    const c = { kind: "cdi", category: "employe", startDate: "2026-01-15", trialEndDate: "2026-03-14" };
    expect([
      effectiveTrialEnd(c, "2026-03-14"),
      effectiveTrialEnd(c, "2026-03-15"),
      effectiveTrialEnd({ ...c, kind: "cdd" }, "2026-03-01"),
      effectiveTrialEnd({ ...c, trialEndDate: null }, "2026-03-01"),
      // La date écrite dépasse déjà un essai initial de deux mois : elle compte le renouvellement.
      effectiveTrialEnd({ ...c, trialEndDate: "2026-03-15" }, "2026-03-01"),
      effectiveTrialEnd({ ...c, category: "inconnue" }, "2026-03-01"),
    ]).toEqual(["2026-05-14", "2026-03-14", "2026-03-14", null, "2026-03-15", "2026-05-14"]);
  });

  it("registre : un poste vide ou inchangé n'ajoute rien", () => {
    const step = (position: string, from: string) => ({ position, from });
    const cell = (...steps: ReturnType<typeof step>[]) => jobCell({ steps } as never);
    expect(
      cell(
        step("Serveur", "2026-01-01"),
        step("", "2026-03-01"),
        step("Serveur", "2026-05-01"),
        step("Chef de rang", "2026-09-01"),
      ),
    ).toBe("Serveur, puis Chef de rang (01/09/2026)");
  });

  it("disponibilités lues dans l'ancienne page : longueur, forme et jour", () => {
    const day = { weekday: 1, status: "partiel", fromTime: "18:00", toTime: "23:00", note: "" };
    expect(readShownAvailability(shownAvailability([day]))).toEqual([day]);
    const sized = (n: number) => `[]${" ".repeat(n - 2)}`;
    expect([readShownAvailability(sized(5_000)), readShownAvailability(sized(5_001))]).toEqual([[], null]);
    expect(["", null, 3, "{}", '[["1","libre"]]', "["].map(readShownAvailability)).toEqual(Array(6).fill(null));
  });

  it("dossier de contrôle : ce qui manque avant ce qui est à revoir", () => {
    const piece = (code: string, status: string) => ({ code, status, detail: "" });
    const gaps = packGaps([
      { id: "1", name: "Zoé", pieces: [piece("contrat", "alerte"), piece("dpae", "ok")] },
      { id: "2", name: "Ana", pieces: [piece("contrat", "manquant")] },
      { id: "3", name: "Bob", pieces: [piece("contrat", "alerte")] },
    ] as never);
    expect(gaps.map((g) => [g.name, g.status])).toEqual([
      ["Ana", "manquant"],
      ["Bob", "alerte"],
      ["Zoé", "alerte"],
    ]);
  });

  it("stage payé : taux à zéro, trop bas ou suffisant", () => {
    const texts = (hourlyRateGross: string | null, monthlyGross: string | null) =>
      internshipWarnings(
        { startDate: "2026-01-05", endDate: "2026-04-30", weeklyHours: "35", hourlyRateGross, monthlyGross },
        "2026-02-01",
        true,
      );
    expect(texts(null, null)).toEqual([expect.stringContaining("sans gratification notée")]);
    expect(texts("0", "600")).toEqual([]);
    expect(texts("1", null)).toEqual([expect.stringContaining("Gratification de stage de 1,00 €")]);
    expect(texts("20", null)).toEqual([]);
  });

  it("durée du contrat à zéro : aucun taux inventé", () => {
    const c = { kind: "cdi", hourlyRateGross: null, monthlyGross: "100", weeklyHours: "0" };
    expect(belowSmic(c, null, "2026-11-01")).toBeNull();
  });

  it("récupération prise avant le 30 juin en trop pour l'année d'avant : le reste compte pour l'année en cours", () => {
    const r = holidayYears({
      contracts: [{ kind: "cdi", startDate: "2020-01-01", endDate: null, weeklyHours: "35" }],
      absences: ["2026-02-02", "2026-02-03"].map((date) => ({ date, kind: "recup_ferie", part: "journee" })),
      worked: new Set(["2025-07-14", "2026-05-01", "2026-05-08", "2026-07-14"]),
      missed: new Set(),
      plannedWeeks: new Set(),
      today: "2026-12-01",
    });
    expect([r.previous.takenHalves, r.previous.dueHalves]).toEqual([2, 0]);
    // Le 1er mai a son propre régime : restent le 8 mai et le 14 juillet, quatre demi-journées dont deux prises.
    expect([r.current.takenHalves, r.current.dueHalves]).toEqual([2, 2]);
  });
});

describe("achats et finance", () => {
  it("commande à refaire : la veille du rythme habituel, au moins un jour après", () => {
    const due = (today: string, ...days: string[]) =>
      habitsFromGroups([{ itemId: "i", supplierId: "s", quantities: days.map(() => "2"), days, pack: null }], today)[0]!
        .due;
    const weekly = ["2026-11-02", "2026-11-09"];
    expect([due("2026-11-14", ...weekly), due("2026-11-15", ...weekly)]).toEqual([false, true]);
    const daily = ["2026-11-02", "2026-11-03"];
    expect([due("2026-11-03", ...daily), due("2026-11-04", ...daily)]).toEqual([false, true]);
  });

  it("stock sans mouvement : après 90 jours, pas au 90e", () => {
    const row = (lastMovement: string | null) => ({
      status: "ok",
      lastMovement,
      item: { name: "Riz", supplierRef: null, barcode: null, family: null, storageZone: null },
    });
    const shown = (last: string | null) =>
      filterStock([row(last)] as never[], { q: "", famille: "", zone: "", vue: "sans-mouvement" }, "2026-04-01").rows
        .length;
    // Du 1er janvier au 1er avril 2026 : 90 jours.
    expect([shown("2026-01-01"), shown("2025-12-31"), shown(null)]).toEqual([0, 1, 1]);
  });

  it("prix inconnus : total à confirmer seulement si aucun prix n'est connu", () => {
    expect([noPriceKnown([]), noPriceKnown(["0", "0.00"]), noPriceKnown(["0", "1"])]).toEqual([false, true, false]);
    expect([unpricedInTotal(["1"]), unpricedInTotal(["0", "1"])]).toEqual(["", "hors 1 produit au prix à confirmer"]);
  });

  it("panier après l'envoi : ce qui n'est pas parti reste, avec sa quantité", () => {
    const l = (itemId: string, amount: string) => ({ itemId, supplierId: "s", amount });
    const added = l("c", "");
    expect(resteApresEnvoi([l("a", "3"), l("b", "2"), added], [l("a", "1"), l("b", "2")])).toEqual([
      l("a", "2"),
      added,
    ]);
    expect([sameCart([l("a", "1")], [l("a", "1")]), sameCart([l("a", "1")], [l("a", "2")])]).toEqual([true, false]);
    expect(["1,5", "0", ",5", "007", "abc", ""].map(typedQuantity)).toEqual(["1.5", null, "0.5", "7", null, null]);
  });

  it("franco : contenance à zéro, bouteille d'un litre et demi, minimum à zéro", () => {
    const q = (o: object, unit: "bouteille" | "L" = "bouteille") =>
      lineFrancoQuantity(unit, { unit: "pièce", netQuantity: null, netUnit: null, ...o } as never, "3")?.toString() ??
      null;
    expect(q({ netQuantity: "0", netUnit: "L" })).toBeNull();
    expect([q({ netQuantity: "150", netUnit: "cl" }), q({ netQuantity: "151", netUnit: "cl" })]).toEqual(["3", null]);
    expect(q({ netQuantity: "75", netUnit: "cl" }, "L")).toBe("2.25");
    const franco = (o: object) =>
      francoOf({ minOrderUnit: null, minOrderQuantity: null, minOrderHt: null, ...o } as never);
    expect(franco({ minOrderUnit: "L", minOrderQuantity: "0", minOrderHt: "0" })).toBeNull();
    expect(franco({ minOrderUnit: "L", minOrderQuantity: "0", minOrderHt: "150" })).toEqual({
      unit: "eur",
      min: "150",
    });
  });

  it("pièce illisible : une image compte à partir de 100 Ko", () => {
    const image = (size: number) => looksLikePriceList({ fileName: "a.png", mime: "image/png", size });
    expect([image(99_999), image(100_000)]).toEqual([false, true]);
    expect(looksLikePriceList({ fileName: "a.pdf", mime: "application/pdf", size: 10 })).toBe(true);
  });

  it("économie possible : fiable après un an d'achats, à un jour près", () => {
    const saving = (firstPurchaseDate: string | null) =>
      potentialSaving({
        lastPaidNormalized: "3",
        best: "2.5",
        quantity12mInBase: "100",
        baseLabel: "au kg",
        firstPurchaseDate,
        today: "2026-12-01",
        isDemo: false,
      });
    expect(saving("2025-12-01")).toMatchObject({ value: "50.00", reliability: "high" });
    expect(saving("2025-12-02")).toMatchObject({ value: "50.00", reliability: "medium" });
    expect(saving(null).reliability).toBe("medium");
  });

  it("objectif annuel : il commence le 1er janvier", () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({
      month: `2026-${String(i + 1).padStart(2, "0")}-01`,
      establishmentId: "e",
      revenueHt: "3100",
    }));
    const at = (today: string) => yearGoal(rows, ["e"], 2026, today);
    expect([at("2026-01-01").targetToDate, at("2025-12-31").targetToDate]).toEqual(["100.00", null]);
    expect(at("2026-01-01").target).toBe("37200.00");
  });

  it("produit vendu : la fiche associée ce jour-là, la plus ancienne encore valable", () => {
    const history = [{ validUntil: "2026-06-30" }, { validUntil: "2026-03-31" }];
    const on = (day: string) => mappingAt("actuelle", history, day, (h) => h.validUntil);
    expect(["2026-03-31", "2026-04-01", "2026-06-30", "2026-07-01"].map(on)).toEqual([
      "2026-03-31",
      "2026-06-30",
      "2026-06-30",
      "actuelle",
    ]);
  });

  it("suivi de la paie : brouillon et pointages à valider signalés dès le premier", () => {
    const warnings = (o: { minutes?: number; pendingClock?: number }) =>
      computePayrollTracking({
        period: { from: "2026-11-02", to: "2026-11-08" },
        today: "2026-11-02",
        planned: o.minutes
          ? [
              {
                establishmentId: "e",
                employeeId: "eva",
                team: "Salle",
                date: "2026-11-05",
                minutes: o.minutes,
                rate: "12",
                published: false,
              } as PlannedRow,
            ]
          : [],
        actual: [],
        versions: [],
        salesByDay: new Map(),
        threshold: null,
        pendingClock: o.pendingClock ?? 0,
        paidLeavePct: "0",
        isDemo: false,
        now: "2026-11-02T12:00:00.000Z",
      }).warnings.join(" ");
    expect(warnings({})).not.toMatch(/non publiée|à valider ignoré/);
    expect(warnings({ minutes: 1 })).toContain("planifiées dans une semaine non publiée");
    expect(warnings({ pendingClock: 1 })).toContain("1 pointage à valider ignoré.");
    expect(warnings({ pendingClock: 2 })).toContain("2 pointages à valider ignorés.");
  });

  it("libellés HACCP : le bon mot pour chaque code, le code lui-même s'il est inconnu", () => {
    expect(equipmentKindLabel("inconnu")).toBe("inconnu");
    expect(receptionCategoryLabel("inconnu")).toBe("inconnu");
    expect(equipmentKindLabel("refrigerateur")).toMatch(/r[ée]frig/i);
    expect(equipmentKindLabel("congelateur")).toMatch(/cong[ée]l/i);
  });
});
