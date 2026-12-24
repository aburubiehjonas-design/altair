import { describe, expect, it } from "vitest";
import {
  D,
  computePayrollEstimate,
  computePayrollTracking,
  type ActualRow,
  type ChargeRateVersion,
  type PlannedRow,
} from "@/lib/finance";

// Données fictives uniquement.
const E = "est-a";
const period = { from: "2026-11-02", to: "2026-11-08" };
const today = "2026-11-04";
const now = "2026-11-04T12:00:00.000Z";
const pl = (date: string, minutes: number, over: Partial<PlannedRow> = {}): PlannedRow => ({
  establishmentId: E,
  employeeId: "eva",
  team: "Salle",
  date,
  minutes,
  rate: "12",
  published: true,
  ...over,
});
const ac = (date: string, minutes: number, over: Partial<ActualRow> = {}): ActualRow => ({
  establishmentId: E,
  employeeId: "eva",
  team: "Salle",
  date,
  minutes,
  rate: "12",
  method: "validated",
  ...over,
});
const v = (effectiveFrom: string, pct: string): ChargeRateVersion => ({
  establishmentId: E,
  effectiveFrom,
  employerChargePct: pct,
  sourceNote: "Taux fictif",
});
const run = (
  planned: PlannedRow[],
  actual: ActualRow[],
  extra: Partial<Parameters<typeof computePayrollTracking>[0]> = {},
) =>
  computePayrollTracking({
    period,
    today,
    planned,
    actual,
    versions: [v("2026-01-01", "40")],
    salesByDay: new Map(),
    threshold: null,
    pendingClock: 0,
    // Montants ci-dessous hors provision de congés payés (testée à part, FIN-06).
    paidLeavePct: "0",
    isDemo: false,
    now,
    ...extra,
  });

describe("FIN-PAYROLL-005 : prévu, réel et écart", () => {
  it("prévu = planning × taux × coefficient ; réel = validé ou pointé jusqu'à aujourd'hui ; écart sur les mêmes jours", () => {
    // Eva : 7 h prévues chaque jour du lundi au samedi ; réel 8 h lundi (validé), 7 h 30 mardi (pointé), rien mercredi.
    const planned = ["02", "03", "04", "05", "06", "07"].map((d) => pl(`2026-11-${d}`, 420));
    const actual = [ac("2026-11-02", 480), ac("2026-11-03", 450, { method: "clock" })];
    const t = run(planned, actual);
    // Prévu : 42 h × 12 = 504 brut ; × 1,40 = 705,60.
    expect(t.plannedGross.value).toBe("504.00");
    expect(t.plannedLoaded).toMatchObject({ value: "705.60", status: "forecast" });
    // Réel : 15 h 30 × 12 = 186 ; × 1,4 = 260,40.
    expect(t.actualLoaded).toMatchObject({ value: "260.40", status: "estimated" });
    // Comparable : lundi et mardi seulement (14 h × 12 × 1,4 = 235,20) ; écart = 25,20.
    expect(t.comparablePlannedLoaded.value).toBe("235.20");
    expect(t.variance.value).toBe("25.20");
    // Projection : réel 260,40 + mercredi (aujourd'hui, 7 h pas encore pointées = 117,60) + jeudi à samedi (352,80) = 730,80.
    expect(t.projection).toMatchObject({ value: "730.80", status: "forecast" });
    const wed = t.days.find((d) => d.date === "2026-11-04")!;
    expect(wed.actual).toBeNull();
    expect(wed.unconfirmedMinutes).toBe(420);
    expect(t.days.find((d) => d.date === "2026-11-05")!.past).toBe(false);
    expect(t.warnings.join(" ")).toMatch(/7 h planifiées sur des jours passés sans validation ni pointage/);
    expect(t.actualLoaded.reliability).toBe("medium");
  });

  it("le réel s'arrête aujourd'hui ; un « non venu » validé vaut 0, pas « Donnée manquante »", () => {
    const t = run([pl("2026-11-02", 420)], [ac("2026-11-02", 0), ac("2026-11-06", 420)]);
    expect(t.days[0]!.actual).toMatchObject({ minutes: 0, gross: null });
    expect(t.actualLoaded.value).toBeNull();
    expect(t.days.find((d) => d.date === "2026-11-06")!.actual).toBeNull();
  });

  it("sans coefficient : brut affiché, chargé « Donnée manquante » ; coefficient versionné appliqué jour par jour", () => {
    const t = run([pl("2026-11-02", 600)], [ac("2026-11-02", 600)], { versions: [] });
    expect(t.actualGross.value).toBe("120.00");
    expect(t.actualLoaded).toMatchObject({ value: null, status: "missing" });
    expect(t.variance.value).toBeNull();
    expect(t.hasCoefficient).toBe(false);
    const u = run([pl("2026-11-02", 60), pl("2026-11-03", 60)], [], {
      versions: [v("2026-01-01", "40"), v("2026-11-03", "50")],
    });
    expect(u.plannedLoaded.value).toBe("34.80"); // 12 × 1,4 + 12 × 1,5
  });

  it("taux manquant : heures non valorisées et signalées, fiabilité faible", () => {
    const t = run([pl("2026-11-02", 420, { rate: null }), pl("2026-11-02", 420, { employeeId: "max" })], []);
    expect(t.plannedGross.value).toBe("84.00");
    expect(t.plannedLoaded.reliability).toBe("low");
    expect(t.warnings.join(" ")).toMatch(/7 h sans taux horaire/);
    expect(t.days[0]!.planned.missingRateMinutes).toBe(420);
  });

  it("semaine non publiée : comptée dans le prévu et signalée", () => {
    const t = run([pl("2026-11-05", 420, { published: false })], []);
    expect(t.draftMinutes).toBe(420);
    expect(t.warnings.join(" ")).toMatch(/semaine non publiée/);
  });
});

describe("C19-074 à C19-076 : comparer ce qui est comparable", () => {
  const max = { employeeId: "max" };
  const sales = new Map([["2026-11-02", "1000.00"]]);

  it("un seul pointage sur deux personnes prévues : écart sur cette personne, pas sur toute la journée", () => {
    const t = run([pl("2026-11-02", 420), pl("2026-11-02", 420, max)], [ac("2026-11-02", 450)], { salesByDay: sales });
    // Eva : 7 h 30 au lieu de 7 h, soit 0,5 × 12 × 1,4 = 8,40 (et non − 109,20 en comptant Max, pas encore validé).
    expect(t.variance.value).toBe("8.40");
    expect(t.teams[0]!.comparablePlanned.loaded).toBe("117.60");
    // Ratio : il manque les heures de Max, donc rien plutôt qu'un pourcentage trop bas.
    expect(t.days[0]!.ratioActual).toBeNull();
    expect(t.ratioActual.value).toBeNull();
  });

  it("journée incomplète mais déjà au-dessus du seuil : toujours signalée", () => {
    const t = run([pl("2026-11-02", 420), pl("2026-11-02", 420, max)], [ac("2026-11-02", 450)], {
      salesByDay: sales,
      threshold: { pct: "10", source: "parametre" },
    });
    expect(t.days[0]!.ratioActual).toBe("12.60");
    expect(t.daysOverThreshold).toEqual(["2026-11-02"]);
  });

  it("une prime seule ne rend pas la journée réelle", () => {
    const t = run([pl("2026-11-02", 420)], [ac("2026-11-03", 420)], {
      salesByDay: sales,
      extras: [
        { establishmentId: E, employeeId: "eva", team: "Salle", date: "2026-11-02", kind: "prime", gross: "10" },
      ],
    });
    // Réel mardi 117,60 + prime 14 ; prévu comparable : la prime seule (mardi n'était pas prévu).
    expect(t.variance.value).toBe("117.60");
    expect(t.days[0]!.ratioActual).toBeNull();
  });

  it("un jour passé sans pointage reste hors de la projection, aujourd'hui y entre", () => {
    const t = run([pl("2026-11-03", 420), pl("2026-11-04", 420)], [ac("2026-11-02", 420)]);
    expect(t.projection.value).toBe("235.20"); // lundi réel + aujourd'hui
    const done = run([pl("2026-11-04", 420)], [ac("2026-11-04", 480)]);
    expect(done.projection.value).toBe("134.40"); // déjà pointé : compté une seule fois
  });

  it("heures faites dans un autre restaurant de la société : elles avancent le seuil, sans être chiffrées", () => {
    const actual = ["2026-11-05", "2026-11-06"].map((d) => ac(d, 420, { contractWeeklyMinutes: 2100 }));
    const elsewhere = ["2026-11-02", "2026-11-03", "2026-11-04"].map((date) => ({
      employeeId: "eva",
      date,
      minutes: 540,
    }));
    const alone = run([], actual, { today: "2026-11-09" });
    expect(alone.actualGross.value).toBe("168.00");
    // 27 h ailleurs + 14 h ici = 41 h : 4 h à +10 % et 2 h à +20 % ici, soit 4,80 + 4,80.
    const t = run([], actual, { today: "2026-11-09", elsewhere });
    expect(t.actualGross.value).toBe("177.60");
    expect(t.actualMinutes).toBe(840);
  });

  it("même jour dans deux restaurants : majoration du jour partagée au prorata", () => {
    const t = run([], [ac("2026-11-02", 1200, { contractWeeklyMinutes: 2100 })], {
      today: "2026-11-09",
      elsewhere: [{ employeeId: "eva", date: "2026-11-02", minutes: 1200 }],
    });
    // 40 h le même jour : 4 h à +10 % et 1 h à +20 % = 7,20 pour les deux, moitié ici.
    expect(t.actualGross.value).toBe("243.60");
  });

  it("jours de congé payé : comptés dans le seuil des 35 h", () => {
    const days = ["2026-11-02", "2026-11-03", "2026-11-04"];
    const t = run(
      [],
      days.map((d) => ac(d, 480, { contractWeeklyMinutes: 2100 })),
      {
        today: "2026-11-09",
        leaveDays: ["2026-11-05", "2026-11-06"].map((date) => ({ employeeId: "eva", date, part: "journee" })),
      },
    );
    // 24 h + 2 jours de 7 h = 38 h : 3 h à +10 % = 3,60.
    expect(t.actualGross.value).toBe("291.60");
  });
});

describe("FIN-PAYROLL-006 : ratio au CA et seuil", () => {
  it("ratio sur les jours qui ont le réel chargé et le CA ; jours au-dessus du seuil", () => {
    const sales = new Map([
      ["2026-11-02", "400.00"],
      ["2026-11-03", "1000.00"],
      ["2026-11-05", "900.00"],
    ]);
    const t = run(
      [pl("2026-11-02", 600), pl("2026-11-03", 600), pl("2026-11-05", 600)],
      [ac("2026-11-02", 600), ac("2026-11-03", 600)],
      { salesByDay: sales, threshold: { pct: "30", source: "parametre" } },
    );
    // 168 € chargés par jour : lundi 42 %, mardi 16,8 %.
    expect(t.days[0]!.ratioActual).toBe("42.00");
    expect(t.days[1]!.ratioActual).toBe("16.80");
    expect(t.daysOverThreshold).toEqual(["2026-11-02"]);
    expect(t.ratioActual.value).toBe("24.00"); // 336 ÷ 1 400
    expect(t.ratioPlanned.value).toBe("21.91"); // 504 ÷ 2 300
    expect(t.salesHt.value).toBe("2300.00");
    expect(t.threshold.value).toBe("30.00");
  });

  it("sans ventes visibles ni seuil : « Donnée manquante », aucune alerte inventée", () => {
    const t = run([pl("2026-11-02", 600)], [ac("2026-11-02", 600)], { salesByDay: null });
    expect(t.ratioActual).toMatchObject({ value: null, status: "missing" });
    expect(t.threshold).toMatchObject({ value: null, status: "missing" });
    expect(t.daysOverThreshold).toEqual([]);
    expect(t.warnings.join(" ")).toMatch(/Ventes non visibles/);
  });
});

describe("FIN-PAYROLL-007 : équipes et semaines", () => {
  it("répartition par équipe et par semaine, prévu comparable par groupe", () => {
    const t = run(
      [pl("2026-11-02", 420), pl("2026-11-02", 480, { employeeId: "max", team: "Cuisine" }), pl("2026-11-05", 420)],
      [ac("2026-11-02", 450), ac("2026-11-02", 480, { employeeId: "max", team: "Cuisine" })],
    );
    expect(t.teams.map((x) => x.key)).toEqual(["Cuisine", "Salle"]);
    const salle = t.teams.find((x) => x.key === "Salle")!;
    expect(salle.planned.loaded).toBe("235.20");
    expect(salle.comparablePlanned.loaded).toBe("117.60");
    expect(salle.actual.loaded).toBe("126.00");
    expect(t.weeks).toHaveLength(1);
    expect(t.weeks[0]).toMatchObject({ key: "2026-11-02", from: "2026-11-02", to: "2026-11-08" });
  });
});

describe("FIN-PAYROLL-013 : majorations dans le prévu et le réel", () => {
  const week = ["02", "03", "04", "05", "06"].map((d) => `2026-11-${d}`);
  it("35 h au contrat, 45 h travaillées : 4 h à +10 %, 4 h à +20 %, 2 h à +50 %, comme le bandeau du planning", () => {
    const planned = week.map((d) => pl(d, 540, { contractWeeklyMinutes: 2100, startTime: "10:00" }));
    const actual = week.map((d) => ac(d, 540, { contractWeeklyMinutes: 2100 }));
    const t = run(planned, actual, { today: "2026-11-09" });
    // 35 × 12 + 4 × 13,2 + 4 × 14,4 + 2 × 18 = 566,40 brut ; × 1,4 = 792,96.
    expect(t.plannedGross.value).toBe("566.40");
    expect(t.plannedLoaded.value).toBe("792.96");
    expect(t.actualLoaded.value).toBe("792.96");
    expect(t.variance.value).toBe("0.00");
    // Les majorations portent sur les derniers jours de la semaine.
    expect(t.days.find((d) => d.date === "2026-11-02")!.actual!.gross).toBe("108.00");
    expect(t.warnings.join(" ")).toMatch(/10 h réalisées avec majoration/);
    expect(t.warnings.join(" ")).toMatch(/à valider par l'expert-comptable/);
  });

  it("période commencée en milieu de semaine : les heures d'avant situent la position dans la semaine", () => {
    const planned = week.map((d) => pl(d, 540, { contractWeeklyMinutes: 2100 }));
    const t = run(planned, [], { period: { from: "2026-11-04", to: "2026-11-08" }, today: "2026-11-01" });
    // Mercredi à vendredi : 27 h × 12 = 324 + majorations 4,80 + 9,60 + 12 = 350,40.
    expect(t.plannedGross.value).toBe("350.40");
    // Sans durée de contrat transmise : taux normal.
    const flat = run(
      week.map((d) => pl(d, 540)),
      [],
      { period: { from: "2026-11-04", to: "2026-11-08" }, today: "2026-11-01" },
    );
    expect(flat.plannedGross.value).toBe("324.00");
  });

  it("temps partiel 24 h et extra : complémentaires +10 % / +25 %, extra majoré seulement au-delà de 35 h", () => {
    const tom = [
      pl("2026-11-02", 900, { employeeId: "tom", contractWeeklyMinutes: 1440 }),
      pl("2026-11-03", 900, { employeeId: "tom", contractWeeklyMinutes: 1440 }),
    ];
    // 24 × 12 + 2,4 × 13,2 + 3,6 × 15 = 373,68.
    expect(run(tom, [], { today: "2026-11-01" }).plannedGross.value).toBe("373.68");
    const xtra = [
      pl("2026-11-02", 900, { employeeId: "x", contractWeeklyMinutes: null }),
      pl("2026-11-03", 900, { employeeId: "x", contractWeeklyMinutes: null }),
    ];
    expect(run(xtra, [], { today: "2026-11-01" }).plannedGross.value).toBe("360.00");
  });
});

describe("FIN-PAYROLL-014 : primes et avantages en nature", () => {
  it("ajoutés au prévu et au réel de leur jour, chargés ; sans coefficient : brut", () => {
    const x = (date: string, gross: string, kind: "prime" | "repas" = "prime") => ({
      establishmentId: E,
      employeeId: "eva",
      team: "Salle",
      date,
      kind,
      gross,
    });
    const t = run([pl("2026-11-02", 420)], [ac("2026-11-02", 420)], {
      extras: [x("2026-11-02", "9", "repas"), x("2026-11-06", "100")],
    });
    // Lundi : 84 × 1,4 = 117,60 + repas : cotisations patronales seules (9 × 0,4 = 3,60, FIN-06) = 121,20 ;
    // vendredi (à venir) : prime 140 au prévu seulement.
    expect(t.actualLoaded.value).toBe("121.20");
    expect(t.actualGross.value).toBe("84.00");
    expect(t.plannedLoaded.value).toBe("261.20");
    expect(t.variance.value).toBe("0.00");
    expect(t.projection.value).toBe("261.20");
    expect(t.extras.value).toBe("143.60");
    expect(t.days.find((d) => d.date === "2026-11-06")!.planned).toMatchObject({ minutes: 0, loaded: "140.00" });
    const raw = run([], [], { versions: [], extras: [x("2026-11-02", "100")] });
    expect(raw.extras.value).toBeNull();
    expect(raw.actualGross.value).toBe("100.00");
    expect(run([], []).extras.value).toBeNull();
  });
});

describe("FIN-06 : une seule masse salariale", () => {
  it("le réel de Masse salariale égale la masse salariale estimée de Mon argent et Bénéfice (congés payés, primes, repas)", () => {
    const days = ["2026-11-02", "2026-11-03"].flatMap((date) =>
      ["eva", "max"].map((employeeId) => ({ date, employeeId })),
    );
    const extras = [
      {
        establishmentId: E,
        employeeId: "eva",
        team: "Salle",
        date: "2026-11-02",
        kind: "prime" as const,
        gross: "100",
      },
      { establishmentId: E, employeeId: "max", team: "Salle", date: "2026-11-03", kind: "repas" as const, gross: "9" },
    ];
    const t = computePayrollTracking({
      period: { from: "2026-11-02", to: "2026-11-03" },
      today,
      planned: [],
      actual: days.map((d) => ac(d.date, 420, { employeeId: d.employeeId })),
      versions: [v("2026-01-01", "40")],
      salesByDay: new Map(),
      threshold: null,
      pendingClock: 0,
      extras,
      isDemo: false,
      now,
    });
    const e = computePayrollEstimate({
      period: { from: "2026-11-02", to: "2026-11-03" },
      establishmentIds: [E],
      days: days.map((d) => ({
        establishmentId: E,
        employeeId: d.employeeId,
        date: d.date,
        minutes: 420,
        method: "validated" as const,
        rate: "12",
        rateMethod: "hourly" as const,
        contractWeeklyMinutes: null,
      })),
      bonuses: extras.map((x) => ({
        establishmentId: E,
        employeeId: x.employeeId,
        date: x.date,
        amountGross: x.gross,
        kind: x.kind,
      })),
      versions: [v("2026-01-01", "40")],
      payrollCharges: [],
      notes: [],
      withDetail: false,
      isDemo: false,
      now,
    });
    // 28 h × 12 = 336 + prime 100 = 436 ; + 10 % de congés payés = 479,60 ; × 1,4 = 671,44 ; + repas 9 × 0,4 = 3,60.
    expect(t.actualLoaded.value).toBe("675.04");
    expect(e.loadedHt.value).toBe(t.actualLoaded.value);
    expect(t.actualLoaded.warnings.join(" ")).toMatch(/provision de congés payés de 10 %/);
  });
});

describe("Coût d'une ligne calculé une seule fois (audit vitesse 360°)", () => {
  it("jours, semaines, équipes, postes et totaux restent d'accord, avec deux coefficients et une ligne sans taux", () => {
    const people = ["eva", "tom", "lea"];
    const planned = people.flatMap((employeeId, i) =>
      ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-06"].map((d) =>
        pl(d, 420 + 15 * i, {
          employeeId,
          team: i ? "Cuisine" : "Salle",
          position: i === 1 ? "Commis" : null,
          rate: employeeId === "lea" ? null : ["12.02", "13.37"][i]!,
        }),
      ),
    );
    const actual = people.flatMap((employeeId, i) =>
      ["2026-11-02", "2026-11-03"].map((d) =>
        ac(d, 400 + 10 * i, { employeeId, team: i ? "Cuisine" : "Salle", rate: employeeId === "lea" ? null : "12.02" }),
      ),
    );
    const r = run(planned, actual, {
      versions: [v("2026-01-01", "30"), v("2026-11-03", "42.5")],
      paidLeavePct: "10",
    });
    // Référence au centime près : brut × 1,10 (congés payés) × (1 + coefficient du jour).
    const g = (min: number, rate: string) => new D(rate).times(min).div(60).times("1.1");
    const day = (coef: string) =>
      g(420, "12.02").plus(g(435, "13.37")).times(coef).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2);
    expect(r.days.find((x) => x.date === "2026-11-02")!.planned.loaded).toBe(day("1.3"));
    expect(r.days.find((x) => x.date === "2026-11-03")!.planned.loaded).toBe(day("1.425"));
    const total = g(420, "12.02").plus(g(435, "13.37"));
    expect(r.plannedLoaded.value).toBe(
      total.times("1.3").plus(total.times("1.425").times(3)).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2),
    );
    const near = (groups: { planned: { gross: string | null } }[]) =>
      groups
        .reduce((t, x) => t.plus(x.planned.gross ?? "0"), new D(0))
        .minus(r.plannedGross.value!)
        .abs();
    for (const groups of [r.days, r.weeks, r.teams, r.positions]) expect(near(groups).lte("0.04")).toBe(true);
    expect(r.teams.reduce((t, x) => t + x.planned.missingRateMinutes, 0)).toBe(4 * 450);
    // Prévu comparable : seulement les deux jours pointés.
    expect(r.comparablePlannedLoaded.value).toBe(
      total.times("1.3").plus(total.times("1.425")).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2),
    );
  });
});
