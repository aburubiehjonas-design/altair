import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, lt } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { importSalesFile, revertImport } from "@/lib/services/finance/sales";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { savePayrollParameters } from "@/lib/services/team/payroll-cost";
import {
  calendarForecast,
  createForecastEvent,
  deleteForecastEvent,
  ForecastEventError,
  listForecastEvents,
} from "@/lib/services/finance/forecast-calendar";
import { applyAutoPlanning, autoPlanningProposal, AutoPlanningError } from "@/lib/services/team/auto-planning";
import { sinceFirstSale, strategyBase, strategyPeriod } from "@/lib/services/finance/strategy";
import { createExpense } from "@/lib/services/finance/expenses";
import { simulateHire } from "@/lib/finance";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, other: string, estB: string, alice: string, bruno: string, denis: string;
const as = (role: AccessContext["role"], establishmentIds: string[] | null = null): AccessContext => ({
  ...A.ctx,
  role,
  establishmentIds,
});
const plus = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const MONDAY = "2026-12-14";
/** Le jour où la proposition est demandée : avant la semaine, rien n'est encore passé. */
const AVANT = "2026-12-01";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Calendrier");
  B = await makeTenant("CalendrierVoisin");
  const co = await createCompany(A.ctx, { legalName: "Calendrier SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Paris", postalCode: "75011" })).id;
  other = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot sans adresse" })).id;
  const coB = await createCompany(B.ctx, { legalName: "Voisin SAS" });
  estB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Ailleurs" })).id;
  // Ventes N-1 : 1 100 € TTC (1 000 HT) par jour de novembre 2025 à janvier 2026, 1 650 € TTC (1 500 HT) en vacances (zone C), 660 € TTC les fériés.
  const lines = ["date;reference;categorie;montant_ttc;taux_tva;couverts"];
  const holidays = new Set(["2025-11-01", "2025-11-11", "2025-12-25", "2026-01-01"]);
  for (let d = "2025-09-01"; d <= "2026-01-31"; d = plus(d, 1)) {
    const vac = (d >= "2025-10-18" && d <= "2025-11-02") || (d >= "2025-12-20" && d <= "2026-01-04");
    const ttc = holidays.has(d) ? "660,00" : vac ? "1650,00" : "1100,00";
    lines.push(`${d};T-${d};Cuisine;${ttc};10;40`);
  }
  await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "n-1.csv",
    content: lines.join("\n"),
    today: "2026-12-01",
  });
  // 3 derniers mois (sept. à nov. 2026) : 99 000 € TTC = 90 000 HT, achats et charges.
  await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "recent.csv",
    content: [
      "date;reference;categorie;montant_ttc;taux_tva;couverts",
      "2026-09-15;R1;Cuisine;33000,00;10;1000",
      "2026-10-15;R2;Cuisine;33000,00;10;1000",
      "2026-11-15;R3;Cuisine;33000,00;10;1000",
    ].join("\n"),
    today: "2026-12-01",
  });
  await createExpense(A.ctx, {
    establishmentId: est,
    category: "food",
    label: "Marchandises",
    periodStart: "2026-09-01",
    periodEnd: "2026-11-30",
    amountHt: "27000",
    vatRate: "5.5",
    dataStatus: "real_unvalidated",
  });
  await createExpense(A.ctx, {
    establishmentId: est,
    category: "rent",
    label: "Loyer",
    periodStart: "2026-09-01",
    periodEnd: "2026-11-30",
    amountHt: "9000",
    vatRate: "20",
    dataStatus: "real_unvalidated",
  });
  await savePayrollParameters(A.ctx, {
    establishmentId: est,
    effectiveFrom: "2026-01-01",
    employerChargePct: "42",
    minProductivityHt: "100",
    sourceNote: "Taux fictif",
  });
  // Équipe et 8 semaines de planning habituel : mardi au samedi, 2 serveurs (11–15) et un cuisinier (10–15, pause 30).
  const contract = (h: string) => ({
    kind: "cdi" as const,
    startDate: "2026-01-01",
    position: "Équipier",
    weeklyHours: h,
    hourlyRateGross: "12",
  });
  alice = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Alice",
      birthName: "Exemple",
      contract: contract("35"),
    })
  ).id;
  bruno = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Bruno",
      birthName: "Exemple",
      contract: contract("35"),
    })
  ).id;
  denis = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Denis",
      birthName: "Exemple",
      contract: contract("39"),
    })
  ).id;
  for (let w = 1; w <= 8; w++) {
    for (let i = 1; i <= 5; i++) {
      const date = plus(plus(MONDAY, -7 * w), i);
      await createShift(A.ctx, { establishmentId: est, employeeId: alice, date, startTime: "11:00", endTime: "15:00" });
      await createShift(A.ctx, { establishmentId: est, employeeId: bruno, date, startTime: "11:00", endTime: "15:00" });
      await createShift(A.ctx, {
        establishmentId: est,
        employeeId: denis,
        date,
        startTime: "10:00",
        endTime: "15:00",
        breakMinutes: 30,
      });
    }
  }
}, 120_000);
afterAll(async () => {
  await pool.end();
});

describe("prévisions corrigées du calendrier (FIN-FORECAST-005)", () => {
  it("vacances, fériés et événement chiffré ; zone C déduite du code postal", async () => {
    await createForecastEvent(A.ctx, {
      label: "Salon du chocolat",
      establishmentId: est,
      fromDay: "2026-12-16",
      impactPct: "+25",
    });
    const f = await calendarForecast(A.ctx, [est], { from: "2026-12-14", to: "2026-12-25" });
    const day = (d: string) => f.days.find((x) => x.date === d)!;
    expect(f.effects[0]).toMatchObject({ zone: "C", vacances: { factor: "1.5000" } });
    expect(day("2026-12-15").revenue.value).toBe("1000.00");
    expect(day("2026-12-16").revenue.value).toBe("1250.00");
    expect(day("2026-12-16").labels).toEqual(["Salon du chocolat"]);
    expect(day("2026-12-21").revenue.value).toBe("1500.00");
    expect(day("2026-12-21").labels).toEqual(["Vacances de Noël"]);
    expect(day("2026-12-25").labels).toContain("Férié : Noël");
    expect(day("2026-12-21").revenue.status).toBe("forecast");
  });

  it("événements : droits, établissement, isolation, audit", async () => {
    await expect(
      createForecastEvent(as("manager"), { label: "Concert", establishmentId: est, fromDay: "2026-12-18" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(
      createForecastEvent(B.ctx, { label: "Intrus", establishmentId: est, fromDay: "2026-12-18" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(
      createForecastEvent(as("director", [est]), { label: "Tous", fromDay: "2026-12-18" }),
    ).rejects.toBeInstanceOf(ForecastEventError);
    await expect(
      createForecastEvent(A.ctx, { label: "Trop", establishmentId: est, fromDay: "2026-12-18", impactPct: "900" }),
    ).rejects.toThrow(/Effet attendu/);
    await expect(
      createForecastEvent(A.ctx, {
        label: "À l'envers",
        establishmentId: est,
        fromDay: "2026-12-18",
        toDay: "2026-12-10",
      }),
    ).rejects.toThrow(/avant le début/);
    const all = await createForecastEvent(A.ctx, {
      label: "Travaux de rue",
      fromDay: "2026-12-18",
      toDay: "2026-12-19",
      impactPct: "-30",
    });
    expect(
      (await listForecastEvents(A.ctx, [other], { from: "2026-12-01", to: "2026-12-31" })).map((e) => e.label),
    ).toEqual(["Travaux de rue"]);
    expect(await listForecastEvents(B.ctx, [estB], { from: "2026-12-01", to: "2026-12-31" })).toEqual([]);
    await expect(deleteForecastEvent(B.ctx, all.id)).rejects.toBeInstanceOf(ForecastEventError);
    await expect(deleteForecastEvent(as("director", [est]), all.id)).rejects.toBeInstanceOf(ForecastEventError);
    await deleteForecastEvent(A.ctx, all.id);
    const logs = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.entityType, "forecast_event")));
    expect(logs.map((l) => l.action).sort()).toEqual([
      "forecast_event.create",
      "forecast_event.create",
      "forecast_event.delete",
    ]);
  });

  it("un même jour garde son montant, quelle que soit la période demandée (C19-495)", async () => {
    const [from, to, today] = ["2026-12-01", "2027-01-10", "2026-12-01"];
    const all = await calendarForecast(A.ctx, [est], { from, to }, undefined, today);
    // Au 1er novembre, puis au 11 et à Noël 2025 : sans date commune, chaque période apprenait d'autres jours.
    for (const cut of ["2026-12-07", "2026-12-19", "2026-12-31"]) {
      const parts = [
        await calendarForecast(A.ctx, [est], { from, to: cut }, undefined, today),
        await calendarForecast(A.ctx, [est], { from: plus(cut, 1), to }, undefined, today),
      ];
      expect(parts.flatMap((x) => x.days.map((d) => d.revenue.value))).toEqual(all.days.map((d) => d.revenue.value));
      expect(parts.map((x) => x.effects)).toEqual([all.effects, all.effects]);
    }
  });

  it("établissement sans code postal : zone inconnue, signalée", async () => {
    const f = await calendarForecast(A.ctx, [other], { from: "2026-12-21", to: "2026-12-21" });
    expect(f.effects[0]!.zone).toBeNull();
  });
});

describe("planning proposé (TEAM-AUTO-001)", () => {
  it("proposition : prévision du calendrier ÷ productivité, habitudes, vacances qui ajoutent du monde", async () => {
    const p = await autoPlanningProposal(A.ctx, est, "2026-12-23", undefined, AVANT);
    expect(p.monday).toBe("2026-12-21");
    expect(p.productivity).toEqual({ value: "100.00", source: "parametre" });
    const tue = p.days[1]!;
    expect(tue.forecastHt).toBe("1500.00");
    expect(p.source[tue.date]).toBe("prevision");
    expect(tue.neededMinutes).toBe(15 * 60);
    expect(tue.proposedMinutes).toBeGreaterThan(12 * 60);
    expect(p.shifts.filter((s) => s.date === tue.date).map((s) => s.employeeId)).toEqual(
      expect.arrayContaining([alice, bruno, denis]),
    );
    // Personne sur un jour sans habitude (lundi).
    expect(p.shifts.some((s) => s.date === "2026-12-21")).toBe(false);
  });

  it("droits et isolation", async () => {
    await expect(autoPlanningProposal(B.ctx, est, MONDAY, undefined, AVANT)).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    await expect(autoPlanningProposal(as("manager", [other]), est, MONDAY, undefined, AVANT)).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    await expect(applyAutoPlanning(as("viewer"), est, MONDAY, "all", undefined, AVANT)).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    // RH : pas de droit finance → heures habituelles, signalé.
    const rh = await autoPlanningProposal(as("rh"), est, MONDAY, undefined, AVANT);
    expect(rh.warnings[0]).toMatch(/ne voit pas les prévisions/);
  });

  it("disponibilités déclarées et shift dans un autre établissement (C02-024, C02-025)", async () => {
    const tue = plus(MONDAY, 1);
    const mine = (p: Awaited<ReturnType<typeof autoPlanningProposal>>) =>
      p.shifts.filter((s) => s.employeeId === alice).map((s) => s.date);
    const before = await autoPlanningProposal(A.ctx, est, MONDAY, undefined, AVANT);
    expect(mine(before)).toContain(tue);
    const [av] = await db
      .insert(schema.employeeAvailabilities)
      .values({ organizationId: A.org.id, employeeId: alice, weekday: 2, status: "indisponible" })
      .returning();
    const [away] = await db
      .insert(schema.shifts)
      .values({
        organizationId: A.org.id,
        establishmentId: other,
        employeeId: bruno,
        team: "Salle",
        date: tue,
        startTime: "08:00",
        endTime: "18:00",
        breakMinutes: 60,
        createdBy: A.userId,
      })
      .returning();
    try {
      const p = await autoPlanningProposal(A.ctx, est, MONDAY, undefined, AVANT);
      expect(mine(p)).not.toContain(tue);
      expect(p.days[1]!.existingMinutes).toBe(before.days[1]!.existingMinutes);
      expect(p.days[1]!.proposedMinutes).toBe(before.days[1]!.proposedMinutes);
      expect(p.shifts.some((s) => s.date === tue && s.employeeId === bruno)).toBe(false);
    } finally {
      await db.delete(schema.employeeAvailabilities).where(eq(schema.employeeAvailabilities.id, av!.id));
      await db.delete(schema.shifts).where(eq(schema.shifts.id, away!.id));
    }
  });

  it("mois clos (FIN-004) : la proposition ne s'ajoute pas dans un mois clôturé", async () => {
    const [closed] = await db
      .insert(schema.periodCloses)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        month: MONDAY.slice(0, 7),
        snapshot: {},
        closedBy: A.userId,
      })
      .returning();
    try {
      await expect(applyAutoPlanning(A.ctx, est, MONDAY, "all", undefined, AVANT)).rejects.toThrow(/clôturé/);
    } finally {
      await db.delete(schema.periodCloses).where(eq(schema.periodCloses.id, closed!.id));
    }
  });

  it("la proposition a changé depuis l'affichage : rien d'ajouté en silence (C12-205)", async () => {
    const tue = plus(MONDAY, 1);
    const p = await autoPlanningProposal(A.ctx, est, MONDAY, undefined, AVANT);
    const shown = p.shifts.filter((s) => s.date === tue && s.employeeId === alice);
    expect(shown).toHaveLength(1);
    const [off] = await db
      .insert(schema.planningAbsences)
      .values({
        organizationId: A.org.id,
        employeeId: alice,
        date: tue,
        kind: "conge_paye",
        part: "journee",
        createdBy: A.userId,
      })
      .returning();
    try {
      await expect(
        applyAutoPlanning(
          A.ctx,
          est,
          MONDAY,
          p.shifts.map((s) => s.key),
          undefined,
          AVANT,
        ),
      ).rejects.toThrow(/a changé depuis l'affichage/);
    } finally {
      await db.delete(schema.planningAbsences).where(eq(schema.planningAbsences.id, off!.id));
    }
  });

  it("semaine commencée : les jours passés gardent leur besoin, sans shift proposé (C12-204)", async () => {
    const thu = plus(MONDAY, 3);
    const p = await autoPlanningProposal(A.ctx, est, MONDAY, undefined, thu);
    expect(p.shifts.length).toBeGreaterThan(0);
    expect(p.shifts.every((s) => s.date >= thu)).toBe(true);
    expect(p.days[1]!.neededMinutes).toBeGreaterThan(0);
    expect(p.days[1]!.note).toMatch(/déjà passé/);
  });

  it("productivité habituelle : seulement les semaines avec un planning et des ventes (C12-203)", async () => {
    const saved = await db
      .select()
      .from(schema.payrollParameters)
      .where(eq(schema.payrollParameters.establishmentId, est));
    await db.delete(schema.payrollParameters).where(eq(schema.payrollParameters.establishmentId, est));
    const S = schema.shifts;
    const first4 = and(eq(S.establishmentId, est), lt(S.date, plus(MONDAY, -28)));
    const gone = await db.select().from(S).where(first4);
    expect(gone.length).toBeGreaterThan(0);
    // Huit semaines de ventes, 1 000 € HT par jour ouvert ; le planning n'existe que sur les quatre dernières.
    const lines = ["date;reference;categorie;montant_ttc;taux_tva;couverts"];
    for (let w = 1; w <= 8; w++)
      for (let i = 1; i <= 5; i++) {
        const day = plus(plus(MONDAY, -7 * w), i);
        lines.push(`${day};H-${day};Cuisine;1100,00;10;40`);
      }
    const sales = await importSalesFile(A.ctx, {
      establishmentId: est,
      fileName: "habituelles.csv",
      content: lines.join("\n"),
      today: "2026-12-14",
    });
    if (!sales.ok) throw new Error(JSON.stringify(sales.errors));
    try {
      await db.delete(S).where(first4);
      const half = await autoPlanningProposal(A.ctx, est, MONDAY, undefined, AVANT);
      // 20 jours × 1 000 € ÷ (20 jours × 12 h 30) ; les ventes des huit semaines donnaient plus du double.
      expect(half.productivity).toEqual({ value: "80.00", source: "habituelle" });
    } finally {
      await db.insert(S).values(gone).onConflictDoNothing();
      await revertImport(A.ctx, sales.batchId, "Fin du test");
      await db.insert(schema.payrollParameters).values(saved);
    }
  });

  it("ajout en brouillon, audité ; une seconde fois : rien à ajouter", async () => {
    const p = await autoPlanningProposal(A.ctx, est, MONDAY, undefined, AVANT);
    const keep = p.shifts.slice(0, 2).map((s) => s.key);
    // Audit ChatGPT PEO-16 : deux validations simultanées, une seule crée les shifts, l'autre voit la proposition périmée.
    const both = await Promise.allSettled([
      applyAutoPlanning(A.ctx, est, MONDAY, keep, undefined, AVANT),
      applyAutoPlanning(A.ctx, est, MONDAY, keep, undefined, AVANT),
    ]);
    const done = both.filter((x) => x.status === "fulfilled");
    expect(done).toHaveLength(1);
    const r = (done[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof applyAutoPlanning>>>).value;
    expect(r.created).toBe(2);
    expect((both.find((x) => x.status === "rejected") as PromiseRejectedResult).reason).toBeInstanceOf(
      AutoPlanningError,
    );
    const avantTout = await db
      .select({ id: schema.auditLog.entityId })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "shift.create")));
    const all = await applyAutoPlanning(A.ctx, est, MONDAY, "all", undefined, AVANT);
    expect(all.created).toBe(p.shifts.length - 2);
    // Écrits par paquets (C10-117) : une ligne au journal par shift, chacune avec le contenu de son shift.
    const lignes = await db
      .select({ id: schema.auditLog.entityId, after: schema.auditLog.after })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "shift.create")));
    const nouvelles = lignes.filter((l) => !avantTout.some((x) => x.id === l.id));
    expect(nouvelles).toHaveLength(all.created);
    for (const l of nouvelles) {
      const [shift] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, l.id!));
      expect(l.after).toMatchObject({ date: shift!.date, startTime: shift!.startTime, employeeId: shift!.employeeId });
    }
    const week = await db
      .select()
      .from(schema.shifts)
      .where(and(eq(schema.shifts.establishmentId, est), eq(schema.shifts.date, plus(MONDAY, 1))));
    expect(week.every((s) => s.note === "Proposé par ALTAIR d'après les prévisions")).toBe(true);
    const published = await db
      .select()
      .from(schema.planningWeeks)
      .where(and(eq(schema.planningWeeks.establishmentId, est), eq(schema.planningWeeks.weekStart, MONDAY)));
    expect(published.filter((w) => w.publishedAt)).toEqual([]);
    await expect(applyAutoPlanning(A.ctx, est, MONDAY, "all", undefined, AVANT)).rejects.toBeInstanceOf(
      AutoPlanningError,
    );
    const logs = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "planning.auto_apply")));
    expect(logs).toHaveLength(2);
  });
});

describe("simulations stratégiques (FIN-STRATEGY-001)", () => {
  it("restaurant récent : la moyenne ne se divise que par les mois écoulés depuis la première vente", () => {
    const p = strategyPeriod("2026-12-01");
    expect(sinceFirstSale(p, null)).toEqual({ period: p, months: 3 });
    expect(sinceFirstSale(p, "2024-05-02")).toEqual({ period: p, months: 3 });
    expect(sinceFirstSale(p, "2026-10-03")).toEqual({ period: { from: "2026-10-01", to: p.to }, months: 2 });
    expect(sinceFirstSale(p, "2026-10-20")).toEqual({ period: { from: "2026-11-01", to: p.to }, months: 1 });
    expect(sinceFirstSale(p, "2026-11-20")).toEqual({ period: { from: "2026-11-01", to: p.to }, months: 1 });
    expect(sinceFirstSale(p, "2026-12-01")).toEqual({ period: p, months: 3 });
  });

  it("base des 3 derniers mois complets, taux de charges des paramètres", async () => {
    expect(strategyPeriod("2026-12-01")).toEqual({ from: "2026-09-01", to: "2026-11-30" });
    const b = await strategyBase(A.ctx, [est], "2026-12-01");
    expect(b.revenueHt).toBe("90000.00");
    expect(b.employerChargePct).toBe("42.00");
    const h = simulateHire(b, { grossMonthly: "2000" });
    expect(h.figures.find((f) => f.key === "hire_cost")!.value).toBe("2840.00");
    await expect(strategyBase(as("chef"), [est], "2026-12-01")).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(strategyBase(B.ctx, [est], "2026-12-01")).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});
