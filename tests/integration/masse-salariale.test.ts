import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { validateShift } from "@/lib/services/team/planning-validation";
import { addManualEvent } from "@/lib/services/team/clock-corrections";
import { payrollMonth } from "@/lib/services/team/payroll";
import { importSalesFile } from "@/lib/services/finance/sales";
import {
  createExpense,
  deleteExpense,
  doubleCountWarning,
  setDoubleCountDecision,
} from "@/lib/services/finance/expenses";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { saveBudget } from "@/lib/services/finance/budget";
import { computedSituations } from "@/lib/services/steering/automation-triggers";
import { listAlerts } from "@/lib/services/core/alerts";
import {
  deletePayrollParameterVersion,
  getPayrollParameters,
  payrollCostInputs,
  laborAlertThresholds,
  payrollOverlapFlags,
  savePayrollParameters,
} from "@/lib/services/team/payroll-cost";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { D } from "@/lib/finance";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let estA: string, estB: string, eva: string, max: string, dir: string;
const nov = { from: "2026-11-01", to: "2026-11-30" };
const today = "2026-11-29";
const as = (role: AccessContext["role"], establishmentIds: string[] | null = null): AccessContext => ({
  ...A.ctx,
  role,
  establishmentIds,
});
const audit = (action: string) =>
  db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, action)));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Masse");
  B = await makeTenant("MasseAutre");
  const co = await createCompany(A.ctx, { legalName: "Masse SAS" });
  estA = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Masse" })).id;
  estB = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Masse" })).id;
  eva = (
    await createEmployee(A.ctx, {
      establishmentId: estA,
      team: "Salle",
      firstName: "Eva",
      birthName: "Exemple",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "12",
      },
    })
  ).id;
  max = (
    await createEmployee(A.ctx, {
      establishmentId: estA,
      team: "Cuisine",
      firstName: "Max",
      birthName: "Fictif",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Commis",
        weeklyHours: "35",
        monthlyGross: "1801.80",
      },
    })
  ).id;
  dir = (
    await createEmployee(A.ctx, {
      establishmentId: estA,
      team: "Salle",
      firstName: "Dora",
      birthName: "Gérante",
      contract: { kind: "dirigeant", startDate: "2026-01-01", position: "Gérante" },
    })
  ).id;
  const bob = (
    await createEmployee(A.ctx, {
      establishmentId: estB,
      team: "Salle",
      firstName: "Bob",
      birthName: "Exemple",
      contract: { kind: "cdi", startDate: "2026-01-01", position: "Serveur", weeklyHours: "35", hourlyRateGross: "15" },
    })
  ).id;
  // Semaine du lundi 2 novembre, publiée : Eva 7 h validées le 2, 7 h planifiées le 3 ; Max 7 h 30 pointées le 4 ; Dora (dirigeante, sans taux) 7 h le 5.
  const s1 = await createShift(A.ctx, {
    establishmentId: estA,
    employeeId: eva,
    date: "2026-11-02",
    startTime: "10:00",
    endTime: "17:00",
  });
  await validateShift(A.ctx, s1.id, {});
  await createShift(A.ctx, {
    establishmentId: estA,
    employeeId: eva,
    date: "2026-11-03",
    startTime: "10:00",
    endTime: "17:00",
  });
  await createShift(A.ctx, {
    establishmentId: estA,
    employeeId: max,
    date: "2026-11-04",
    startTime: "10:00",
    endTime: "17:00",
  });
  await addManualEvent(A.ctx, {
    employeeId: max,
    kind: "in",
    day: "2026-11-04",
    time: "10:00",
    reason: "Oubli de pointage",
  });
  await addManualEvent(A.ctx, {
    employeeId: max,
    kind: "out",
    day: "2026-11-04",
    time: "17:30",
    reason: "Oubli de pointage",
  });
  await createShift(A.ctx, {
    establishmentId: estA,
    employeeId: dir,
    date: "2026-11-05",
    startTime: "10:00",
    endTime: "17:00",
  });
  await setWeekPublished(A.ctx, estA, "2026-11-02", true);
  // Semaine du 9 novembre en brouillon : non comptée.
  await createShift(A.ctx, {
    establishmentId: estA,
    employeeId: eva,
    date: "2026-11-10",
    startTime: "10:00",
    endTime: "17:00",
  });
  // Bistrot : 8 h planifiées, semaine publiée, aucun coefficient saisi.
  await createShift(A.ctx, {
    establishmentId: estB,
    employeeId: bob,
    date: "2026-11-02",
    startTime: "10:00",
    endTime: "18:00",
  });
  await setWeekPublished(A.ctx, estB, "2026-11-02", true);
  const csv = [
    "date;reference;categorie;montant_ttc;taux_tva;montant_ht;couverts;mode_paiement",
    "2026-11-02;T1;Cuisine;1100,00;10;;20;CB",
    "2026-11-28;T2;Cuisine;0,00;10;;0;CB",
  ].join("\n");
  expect((await importSalesFile(A.ctx, { establishmentId: estA, fileName: "nov.csv", content: csv, today })).ok).toBe(
    true,
  );
});
afterAll(async () => {
  await pool.end();
});

describe("paramètres de masse salariale (FIN-PAYROLL-002)", () => {
  it("droits, périmètre et isolement des organisations", async () => {
    const input = {
      establishmentId: estA,
      effectiveFrom: "2026-01-01",
      employerChargePct: "42",
      sourceNote: "Taux fictif transmis par le cabinet",
    };
    await expect(savePayrollParameters(as("manager"), input)).rejects.toThrow(PermissionDeniedError);
    await expect(savePayrollParameters(as("viewer"), input)).rejects.toThrow(PermissionDeniedError);
    await expect(savePayrollParameters(as("director", [estB]), input)).rejects.toThrow(PermissionDeniedError);
    await expect(savePayrollParameters(B.ctx, input)).rejects.toThrow(PermissionDeniedError);
    await expect(getPayrollParameters(B.ctx, estA)).rejects.toThrow(PermissionDeniedError);
    await expect(savePayrollParameters(A.ctx, { ...input, employerChargePct: "142" })).rejects.toThrow(
      /entre 0 et 100/,
    );
    await expect(savePayrollParameters(A.ctx, { ...input, employerChargePct: "", laborAlertPct: "" })).rejects.toThrow(
      /au moins/,
    );
    expect(await db.select().from(schema.payrollParameters)).toHaveLength(0);
  });

  it("enregistrement versionné et audité ; la même date remplace la version", async () => {
    const r = await savePayrollParameters(as("accountant"), {
      establishmentId: estA,
      effectiveFrom: "2026-01-01",
      employerChargePct: "40",
      sourceNote: "Taux fictif",
    });
    expect(r.employerChargePct).toBe("40.00");
    await savePayrollParameters(A.ctx, {
      establishmentId: estA,
      effectiveFrom: "2026-01-01",
      employerChargePct: "42,0",
      sourceNote: "Taux fictif transmis par le cabinet",
    });
    const v = await getPayrollParameters(as("viewer"), estA);
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({
      effectiveFrom: "2026-01-01",
      employerChargePct: "42.00",
      laborAlertPct: null,
      sourceNote: "Taux fictif transmis par le cabinet",
    });
    // Rôle RH, sans la Finance : RH › Masse salariale lit ces paramètres (page en erreur 500 jusqu'à la v0.885).
    expect(await getPayrollParameters(as("rh"), estA)).toHaveLength(1);
    await expect(getPayrollParameters(as("staff"), estA)).rejects.toThrow(PermissionDeniedError);
    const logs = await audit("payroll.parameters.save");
    expect(logs).toHaveLength(2);
    expect(
      logs.find((l) => (l.after as { employerChargePct: string }).employerChargePct === "42.00")?.before,
    ).toMatchObject({ employerChargePct: "40.00" });
  });
});

describe("masse salariale estimée dans le résultat (FIN-PAYROLL-001, 002)", () => {
  it("heures validées, pointées, planning publié × taux du contrat × coefficient ; brouillon non compté", async () => {
    const r = await getOperatingResult(A.ctx, [estA], nov);
    // Eva 14 h × 12 = 168 ; Max 7 h 30 × (1 801,80 ÷ 151,67 = 11,88) = 89,10 → 257,10 ; + 10 % de congés payés (FIN-011) = 282,81 brut ; × 1,42 = 401,59.
    expect(r.payrollGross).toMatchObject({ value: "282.81", status: "estimated" });
    expect(r.payrollLoaded).toMatchObject({ value: "401.59", status: "estimated", reliability: "low" });
    expect(r.laborCostRatio).toMatchObject({ value: "40.16", status: "estimated" }); // 401,5902 ÷ 1 000 HT
    expect(r.missingCategories).not.toContain("payroll");
    const d = r.payrollMethod.detail.find((x) => x.establishmentId === estA)!;
    expect(d.hours).toEqual({ validated: 420, clock: 450, planning: 840 }); // dont 7 h de Dora, sans taux
    expect(d.draftMinutes).toBe(420);
    expect(d.missingRate).toEqual([{ employeeId: dir, minutes: 420 }]);
    expect(d.chargeRate).toMatchObject({
      employerChargePct: "42.00",
      sourceNote: "Taux fictif transmis par le cabinet",
    });
    expect(d.warnings.join(" ")).toMatch(/à valider par l'expert-comptable/);
    expect(r.payrollDetail?.find((x) => x.employeeId === max)).toMatchObject({
      minutes: 450,
      grossHt: "89.10",
      rateMethod: "monthly_converted",
      name: "Max Fictif",
    });
    expect(r.chargesHt.sources.join(" ")).toMatch(/Planning publié, pointages et contrats/);
  });

  it("établissement sans coefficient : brut affiché, chargée « Donnée manquante », rien d'injecté", async () => {
    const r = await getOperatingResult(A.ctx, [estB], nov);
    expect(r.payrollGross.value).toBe("132.00");
    expect(r.payrollLoaded).toMatchObject({ value: null, status: "missing" });
    expect(r.missingCategories).toContain("payroll");
    const both = await getOperatingResult(A.ctx, [estA, estB], nov);
    expect(both.payrollLoaded.value).toBe("401.59");
    expect(both.payrollLoaded.reliability).toBe("low");
    expect(both.payrollLoaded.warnings.join(" ")).toMatch(/1 établissement sans coefficient/);
  });

  it("lecture seule : totaux sans détail par salarié ; chef sans droit Finance refusé", async () => {
    const v = await getOperatingResult(as("viewer"), [estA], nov);
    expect(v.payrollLoaded.value).toBe("401.59");
    expect(v.payrollDetail).toBeUndefined();
    await expect(getOperatingResult(as("chef"), [estA], nov)).rejects.toThrow(PermissionDeniedError);
  });

  it("contrôleur de gestion : voit l'équipe et les totaux, jamais le salaire d'une personne (C02-131)", async () => {
    const v = await getOperatingResult(as("controller"), [estA], nov);
    expect(v.payrollLoaded.value).toBe("401.59");
    expect(v.payrollDetail).toBeUndefined();
    expect((await getOperatingResult(as("accountant"), [estA], nov)).payrollDetail?.length).toBeGreaterThan(0);
  });

  it("gérant restreint à un établissement : rien de l'autre", async () => {
    await expect(getOperatingResult(as("manager", [estB]), [estA], nov)).rejects.toThrow(PermissionDeniedError);
    const r = await getOperatingResult(as("manager", [estB]), [estB], nov);
    expect(r.payrollMethod.detail.map((d) => d.establishmentId)).toEqual([estB]);
    await expect(getOperatingResult(B.ctx, [estA], nov)).rejects.toThrow(PermissionDeniedError);
  });

  it("N-1 : la version du coefficient de l'époque s'applique (aucune version → manquant)", async () => {
    const r = await getOperatingResult(A.ctx, [estA], { from: "2025-11-01", to: "2025-11-30" });
    expect(r.payrollLoaded.value).toBeNull();
  });

  it("préparation de paie inchangée : le planning non publié y reste compté", async () => {
    const p = await payrollMonth(A.ctx, estA, "2026-11");
    expect(p.rows.find((r) => r.employee.id === eva)).toMatchObject({
      workedMin: 21 * 60,
      days: { validated: 1, clock: 0, planned: 2 },
    });
  });
});

describe("charge « salaires et cotisations » saisie (FIN-PAYROLL-003)", () => {
  it("par défaut la charge remplace l'estimation ; « s'ajoute » ; « exclure » ; décisions auditées", async () => {
    const w = await doubleCountWarning(A.ctx, {
      establishmentId: estA,
      category: "payroll",
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
    });
    expect(w?.message).toMatch(/la charge remplace l'estimation/);
    const c = await createExpense(A.ctx, {
      establishmentId: estA,
      category: "payroll",
      label: "Paie novembre (fictive)",
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      amountHt: "3000",
      vatRate: "0",
      dataStatus: "real_unvalidated",
    });
    let r = await getOperatingResult(A.ctx, [estA], nov);
    expect(r.payrollOverlaps).toHaveLength(1);
    expect(r.payrollOverlaps[0]).toMatchObject({
      expenseId: c.id,
      replaced: true,
      excluded: false,
      from: "2026-11-02",
      to: "2026-11-05",
    });
    expect(r.payrollOverlaps[0]!.reason).toMatch(
      /remplacée par la charge « Paie novembre \(fictive\) » \(3\s000,00\s€\sHT sur la période\)/,
    );
    expect(r.laborCostRatio.value).toBe("300.00");
    expect(r.payrollLoaded.value).toBeNull();
    expect((await payrollOverlapFlags(as("controller"), [estA], nov)).get(c.id)).toMatchObject({ replaced: true });

    await setDoubleCountDecision(A.ctx, { id: c.id, decision: "keep", reason: "Primes et mutuelle (fictif)" });
    r = await getOperatingResult(A.ctx, [estA], nov);
    expect(r.payrollOverlaps[0]).toMatchObject({ decision: "keep", replaced: false, excluded: false });
    expect(r.laborCostRatio.value).toBe("340.16"); // (3 000 + 401,5902) ÷ 1 000

    await setDoubleCountDecision(A.ctx, { id: c.id, decision: "exclude" });
    r = await getOperatingResult(A.ctx, [estA], nov);
    expect(r.payrollOverlaps[0]).toMatchObject({ decision: "exclude", excluded: true });
    expect(r.laborCostRatio.value).toBe("40.16");
    expect(await db.select().from(schema.expenseEntries).where(eq(schema.expenseEntries.id, c.id))).toHaveLength(1);

    const logs = await audit("expense.double_count_decision");
    expect(
      logs
        .filter((l) => l.entityId === c.id)
        .map((l) => (l.after as { doubleCountDecision: string }).doubleCountDecision)
        .sort(),
    ).toEqual(["exclude", "keep"]);
    await deleteExpense(A.ctx, { id: c.id, reason: "fin du scénario de test" });
  });

  it("charge prévisionnelle : l'estimation prime sur les semaines estimées, la prévision compte pour le reste", async () => {
    const c = await createExpense(A.ctx, {
      establishmentId: estA,
      category: "payroll",
      label: "Prévision paie",
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      amountHt: "5000",
      vatRate: "0",
      dataStatus: "forecast",
    });
    let r = await getOperatingResult(A.ctx, [estA], nov);
    // Semaine du 2/11 publiée et estimée ; 1/11 et 9–30/11 sans heures comptées (semaine du 9 en brouillon) : 23/30 de la prévision.
    expect(r.payrollOverlaps[0]).toMatchObject({
      expenseId: c.id,
      excluded: true,
      partial: true,
      replaced: false,
      estimateInjected: true,
      keptHt: "3833.3333",
    });
    expect(r.laborCostRatio.value).toBe("423.49"); // (401,5902 + 3 833,3333) ÷ 1 000
    const flags = await payrollOverlapFlags(as("controller"), [estA], nov);
    expect(flags.get(c.id)).toMatchObject({ partial: true, keptHt: "3833.3333" });
    // Sans coefficient au Bistrot : la même prévision y reste entièrement comptée.
    const cb = await createExpense(A.ctx, {
      establishmentId: estB,
      category: "payroll",
      label: "Prévision paie",
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      amountHt: "5000",
      vatRate: "0",
      dataStatus: "forecast",
    });
    r = await getOperatingResult(A.ctx, [estB], nov);
    expect(r.payrollOverlaps[0]).toMatchObject({
      expenseId: cb.id,
      excluded: false,
      estimateInjected: false,
      keptHt: "5000.0000",
    });
    expect(r.chargesByCategory.find((x) => x.category === "payroll")?.amountHt).toBe("5000.00");
    await deleteExpense(A.ctx, { id: c.id, reason: "fin du scénario de test" });
    await deleteExpense(A.ctx, { id: cb.id, reason: "fin du scénario de test" });
  });
});

describe("alerte masse salariale / CA (FIN-PAYROLL-004)", () => {
  const mine = async (ctx: AccessContext = A.ctx, ids = [estA, estB]) =>
    (await listAlerts(ctx, ids, today)).filter((a) => a.kind === "masse_salariale");

  it("aucun seuil (ni paramètre, ni budget) : aucune alerte inventée", async () => {
    expect(await mine()).toEqual([]);
  });

  it("objectif labor cost du budget en repli, puis seuil paramétré", async () => {
    await saveBudget(A.ctx, { establishmentId: estA, month: "2026-11", laborCostPct: "30" });
    let a = await mine();
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({
      severity: "warning",
      href: `/finance/resultat?e=${estA}&from=2026-11-01&to=2026-11-28`,
    });
    expect(a[0]!.title).toBe("Brasserie Masse : masse salariale 40,2 % du CA (seuil 30 %)");
    expect(a[0]!.detail).toMatch(
      /Masse salariale chargée estimée 401,59\s€\sHT du 01\/11\/2026 au 28\/11\/2026 · heures : 14 h 30 validées ou pointées, 14 h planifiées · seuil : objectif coût du personnel du budget · estimation, pas la paie/,
    );
    await savePayrollParameters(A.ctx, {
      establishmentId: estA,
      effectiveFrom: "2026-11-01",
      employerChargePct: "42",
      laborAlertPct: "45",
    });
    expect(await mine()).toEqual([]);
    await savePayrollParameters(A.ctx, {
      establishmentId: estA,
      effectiveFrom: "2026-11-01",
      employerChargePct: "42",
      laborAlertPct: "35",
    });
    a = await mine();
    expect(a).toHaveLength(1);
    expect(a[0]!.detail).toMatch(/seuil : paramètre de masse salariale/);
  });

  it("ventes en retard ou journée en cours : les heures sans ventes en face ne déclenchent rien (C19-122)", async () => {
    const co = await createCompany(A.ctx, { legalName: "Retard SAS" });
    const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bar en retard" })).id;
    const zoe = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: "Zoé",
        birthName: "Fictive",
        contract: {
          kind: "cdi",
          startDate: "2026-01-01",
          position: "Serveuse",
          weeklyHours: "35",
          hourlyRateGross: "12",
        },
      })
    ).id;
    for (const date of ["2026-11-02", "2026-11-09", "2026-11-10", "2026-11-11"])
      await createShift(A.ctx, { establishmentId: est, employeeId: zoe, date, startTime: "10:00", endTime: "17:00" });
    for (const week of ["2026-11-02", "2026-11-09"]) await setWeekPublished(A.ctx, est, week, true);
    await savePayrollParameters(A.ctx, {
      establishmentId: est,
      effectiveFrom: "2026-01-01",
      employerChargePct: "40",
      laborAlertPct: "20",
    });
    const csv = "date;reference;categorie;montant_ttc;taux_tva;montant_ht;couverts;mode_paiement\n";
    const sold = await importSalesFile(A.ctx, {
      establishmentId: est,
      fileName: "z.csv",
      content: `${csv}2026-11-02;Z1;Cuisine;1100,00;10;;20;CB`,
      today,
    });
    expect(sold.ok).toBe(true);
    const alerts = async (day: string) =>
      (await listAlerts(A.ctx, [est], day)).filter((a) => a.kind === "masse_salariale");
    const rule = async (day: string, thresholdPct: string) =>
      (
        await computedSituations(
          A.ctx,
          { trigger: "masse_salariale", params: { thresholdPct } },
          [est],
          day,
          new Date(`${day}T10:00:00Z`),
        )
      ).items;
    // 7 h × 12 × 1,10 × 1,40 = 129,36 € pour 1 000 € HT : 12,9 %. Avec les 28 h du planning, c'était 51,7 %.
    expect(await alerts("2026-11-12")).toEqual([]);
    expect(await rule("2026-11-12", "20")).toEqual([]);
    const [hit] = await rule("2026-11-12", "10");
    expect(hit!.title).toBe("Bar en retard : masse salariale 12,9 % du CA (seuil de la règle 10 %)");
    expect(hit!.detail).toMatch(/129,36\s€\sHT du 01\/11\/2026 au 02\/11\/2026/);
    // Les 5 premiers jours, le mois précédent entier : début décembre parle encore de novembre.
    expect((await rule("2026-12-03", "10"))[0]!.href).toBe(`/finance/resultat?e=${est}&from=2026-11-01&to=2026-11-02`);
    // Aucune vente connue ce mois-ci : rien à diviser.
    expect(await rule("2026-12-20", "10")).toEqual([]);
  });

  it("CA manquant, rôle sans droit Finance, établissement hors périmètre : pas d'alerte", async () => {
    await savePayrollParameters(A.ctx, {
      establishmentId: estB,
      effectiveFrom: "2026-01-01",
      employerChargePct: "40",
      laborAlertPct: "1",
    });
    expect((await mine()).map((x) => x.title)).toEqual([expect.stringMatching(/^Brasserie Masse/)]);
    expect(await mine(as("chef"))).toEqual([]);
    expect(await mine(as("manager", [estB]), [estB])).toEqual([]);
  });

  it("suppression d'une version : motif, audit, périmètre", async () => {
    const [v] = await getPayrollParameters(A.ctx, estB);
    await expect(deletePayrollParameterVersion(as("manager"), { id: v!.id, reason: "erreur" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(
      deletePayrollParameterVersion(as("director", [estA]), { id: v!.id, reason: "erreur" }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(deletePayrollParameterVersion(B.ctx, { id: v!.id, reason: "erreur" })).rejects.toThrow(/introuvable/);
    await expect(deletePayrollParameterVersion(A.ctx, { id: v!.id, reason: "" })).rejects.toThrow(/motif/);
    await deletePayrollParameterVersion(A.ctx, { id: v!.id, reason: "taux saisi par erreur" });
    expect(await getPayrollParameters(A.ctx, estB)).toEqual([]);
    expect((await audit("payroll.parameters.delete"))[0]).toMatchObject({
      entityId: v!.id,
      after: { reason: "taux saisi par erreur" },
    });
  });
});

describe("versions partielles des paramètres, heures entre établissements, K-109", () => {
  it("seuil seul : le coefficient précédent s'applique ; coefficient seul : le seuil précédent reste ; même date : champ vide inchangé", async () => {
    await savePayrollParameters(A.ctx, {
      establishmentId: estB,
      effectiveFrom: "2026-01-01",
      employerChargePct: "40",
      sourceNote: "Taux fictif",
    });
    expect((await getOperatingResult(A.ctx, [estB], nov)).payrollLoaded.value).toBe("184.80"); // 8 h × 15 € × 1,10 (congés payés) × 1,40
    await savePayrollParameters(A.ctx, { establishmentId: estB, effectiveFrom: "2026-11-01", laborAlertPct: "25" });
    let r = await getOperatingResult(A.ctx, [estB], nov);
    expect(r.payrollLoaded.value).toBe("184.80");
    expect(r.payrollMethod.detail[0]!.coefficient.value).toBe("40.00");
    expect((await laborAlertThresholds(A.ctx, [estB], today)).get(estB)).toEqual({ pct: "25.00", source: "parametre" });
    await savePayrollParameters(A.ctx, { establishmentId: estB, effectiveFrom: "2026-11-15", employerChargePct: "45" });
    expect((await laborAlertThresholds(A.ctx, [estB], today)).get(estB)).toEqual({ pct: "25.00", source: "parametre" });
    // Même date d'effet, coefficient laissé vide : la valeur enregistrée est gardée.
    await savePayrollParameters(A.ctx, {
      establishmentId: estB,
      effectiveFrom: "2026-01-01",
      employerChargePct: "",
      laborAlertPct: "30",
    });
    const versions = await getPayrollParameters(A.ctx, estB);
    expect(versions.find((x) => x.effectiveFrom === "2026-01-01")).toMatchObject({
      employerChargePct: "40.00",
      laborAlertPct: "30.00",
      sourceNote: "Taux fictif",
    });
    r = await getOperatingResult(A.ctx, [estB], nov);
    expect(r.payrollLoaded.value).toBe("184.80"); // le 2/11, avant la version du 15/11
    for (const x of versions.filter((x) => x.effectiveFrom !== "2026-01-01"))
      await deletePayrollParameterVersion(A.ctx, { id: x.id, reason: "fin du scénario de test" });
  });

  it("lecture seule (sans « team.view ») : un établissement d'un seul salarié valorisé affiche son total (choix du porteur, 29/11/2026), sans détail par salarié", async () => {
    const csv = [
      "date;reference;categorie;montant_ttc;taux_tva;montant_ht;couverts;mode_paiement",
      "2026-11-02;B1;Salle;110,00;10;;5;CB",
    ].join("\n");
    expect(
      (await importSalesFile(A.ctx, { establishmentId: estB, fileName: "bistrot.csv", content: csv, today })).ok,
    ).toBe(true);
    const owner = await getOperatingResult(A.ctx, [estB], nov);
    expect(owner.payrollGross.value).toBe("132.00");
    const viewer = await getOperatingResult(as("viewer"), [estB], nov);
    expect(viewer.payrollGross.value).toBe("132.00");
    expect(viewer.payrollLoaded.value).toBe(owner.payrollLoaded.value);
    expect(viewer.payrollMethod.detail[0]).toMatchObject({ confidential: false });
    expect(viewer.payrollDetail).toBeUndefined();
    expect(viewer.laborCostRatio.value).toBe(owner.laborCostRatio.value);
    const alerts = (await listAlerts(as("viewer"), [estB], today)).filter((x) => x.kind === "masse_salariale");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.detail).toMatch(/184,80\s€\sHT/);
  });

  it("planifié dans un établissement, pointé dans un autre le même jour (mutation) : seules les heures pointées comptent", async () => {
    // Zoé est planifiée à la Brasserie le 6/11 (semaine publiée, shift non validé), puis mutée au Bistrot où elle pointe ce jour-là.
    const zoe = (
      await createEmployee(A.ctx, {
        establishmentId: estA,
        team: "Salle",
        firstName: "Zoé",
        birthName: "Fictive",
        contract: {
          kind: "cdi",
          startDate: "2026-01-01",
          position: "Serveuse",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      })
    ).id;
    await createShift(A.ctx, {
      establishmentId: estA,
      employeeId: zoe,
      date: "2026-11-06",
      startTime: "10:00",
      endTime: "17:00",
    });
    await db.update(schema.employees).set({ establishmentId: estB }).where(eq(schema.employees.id, zoe));
    await addManualEvent(A.ctx, {
      employeeId: zoe,
      kind: "in",
      day: "2026-11-06",
      time: "10:00",
      reason: "Oubli de pointage",
    });
    await addManualEvent(A.ctx, {
      employeeId: zoe,
      kind: "out",
      day: "2026-11-06",
      time: "16:00",
      reason: "Oubli de pointage",
    });
    const r = await getOperatingResult(A.ctx, [estA, estB], nov);
    const a = r.payrollMethod.detail.find((d) => d.establishmentId === estA)!,
      b = r.payrollMethod.detail.find((d) => d.establishmentId === estB)!;
    expect(a.hours.planning).toBe(14 * 60); // Eva le 3/11 et Dora le 5/11, pas Zoé le 6/11
    expect(a.warnings.join(" ")).toMatch(
      /7 h planifiées non comptées : le salarié a des heures validées ou pointées dans un autre établissement/,
    );
    expect(b.hours.clock).toBe(6 * 60);
    expect(r.payrollDetail?.filter((d) => d.employeeId === zoe)).toMatchObject([
      { establishmentId: estB, minutes: 360, grossHt: "78.00" },
    ]);
    // FIN-006 : la Brasserie seule écarte aussi le planning de Zoé, et la somme des établissements égale le groupe.
    const onlyA = await getOperatingResult(A.ctx, [estA], nov),
      onlyB = await getOperatingResult(A.ctx, [estB], nov);
    expect(onlyA.payrollMethod.detail[0]!.hours.planning).toBe(14 * 60);
    expect(onlyA.payrollMethod.detail[0]!.warnings.join(" ")).toMatch(/7 h planifiées non comptées/);
    for (const k of ["payrollGross", "payrollLoaded"] as const) {
      expect(new D(onlyA[k].value!).plus(onlyB[k].value!).toFixed(2)).toBe(r[k].value);
    }
  });

  it("C19-021 : 40 h dans deux établissements de la même société = mêmes heures supplémentaires que la feuille de paie", async () => {
    const lou = (
      await createEmployee(A.ctx, {
        establishmentId: estB,
        team: "Salle",
        firstName: "Lou",
        birthName: "Fictif",
        contract: {
          kind: "cdi",
          startDate: "2026-01-01",
          position: "Serveur",
          weeklyHours: "35",
          hourlyRateGross: "15",
        },
      })
    ).id;
    // Du lundi 5 au vendredi 9 octobre, 8 h par jour : trois jours à la Brasserie, deux au Bistrot.
    for (const [k, day] of ["05", "06", "07", "08", "09"].entries()) {
      const s = await createShift(A.ctx, {
        establishmentId: k < 3 ? estA : estB,
        employeeId: lou,
        date: `2026-10-${day}`,
        startTime: "10:00",
        endTime: "18:00",
      });
      await validateShift(A.ctx, s.id, {});
    }
    const oct = { from: "2026-10-01", to: "2026-10-31" };
    const group = await getOperatingResult(A.ctx, [estA, estB], oct);
    const onlyA = await getOperatingResult(A.ctx, [estA], oct),
      onlyB = await getOperatingResult(A.ctx, [estB], oct);
    const slip = (await payrollMonth(A.ctx, estB, "2026-10")).rows.find((r) => r.employee.id === lou)!;
    expect(onlyB.payrollMethod.detail[0]!.overtime).toMatchObject({ ot10: 240, ot20: 60, ot50: 0 });
    expect(onlyB.payrollMethod.detail[0]!.overtime).toMatchObject({ ot10: slip.split.ot10, ot20: slip.split.ot20 });
    expect(onlyA.payrollMethod.detail[0]!.overtime).toMatchObject({ ot10: 0, ot20: 0 });
    expect(new D(onlyA.payrollGross.value!).plus(onlyB.payrollGross.value!).toFixed(2)).toBe(group.payrollGross.value);
  });

  it("C02-107 : semaine publiée pour la salle seulement, le brouillon de la cuisine n'est pas compté", async () => {
    const day = "2026-07-07";
    for (const employeeId of [eva, max])
      await createShift(A.ctx, { establishmentId: estA, employeeId, date: day, startTime: "10:00", endTime: "15:00" });
    await setWeekPublished(A.ctx, estA, day, true, { team: "Salle" });
    const period = { from: day, to: day };
    const minutes = async () =>
      (await payrollCostInputs(A.ctx, [estA], period)).days.filter((d) => d.minutes > 0).map((d) => d.employeeId);
    expect(await minutes()).toEqual([eva]);
    expect((await payrollCostInputs(A.ctx, [estA], period)).notes[0]!.draftMinutes).toBe(300);
    await setWeekPublished(A.ctx, estA, day, true, { team: "Cuisine" });
    expect((await minutes()).sort()).toEqual([eva, max].sort());
  });
});
