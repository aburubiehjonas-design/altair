import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createExpense } from "@/lib/services/finance/expenses";
import { importSalesFile } from "@/lib/services/finance/sales";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import {
  ProfitError,
  corporateTaxSettings,
  getProfitBreakdown,
  resetCorporateTaxSettings,
  saveCorporateTaxSettings,
} from "@/lib/services/finance/profit";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, co: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Benef");
  B = await makeTenant("Autre");
  co = (await createCompany(A.ctx, { legalName: "Benef SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId: co, name: "Benef Paris" })).id;
  const csv = [
    "type_ligne;date;heure;reference;categorie;montant_ttc;taux_tva;montant_ht",
    "vente;2025-12-02;12:15;N1;Cuisine;110,00;10;100,00",
    "vente;2026-12-01;12:30;T1;Cuisine;220,00;10;200,00",
    "vente;2026-12-01;20:10;T2;Cuisine;110,00;10;100,00",
    "vente;2026-12-02;13:00;T3;Cuisine;330,00;10;300,00",
  ].join("\n");
  const imp = await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "dec.csv",
    content: csv,
    today: "2026-12-03",
  });
  expect(imp.ok).toBe(true);
  await createExpense(A.ctx, {
    establishmentId: est,
    category: "rent",
    label: "Loyer",
    periodStart: "2026-12-01",
    periodEnd: "2026-12-31",
    amountHt: "3100",
    vatRate: "20",
    dataStatus: "real_unvalidated",
  });
  await createExpense(A.ctx, {
    establishmentId: est,
    category: "rent",
    label: "Loyer N-1",
    periodStart: "2025-12-01",
    periodEnd: "2025-12-31",
    amountHt: "3100",
    vatRate: "20",
    dataStatus: "real_unvalidated",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("Vue Bénéfice (FIN-PROFIT-001 à 004)", () => {
  it("par jour : même total que le résultat estimé, comparaison au même jour de semaine N-1", async () => {
    const p = { from: "2026-12-01", to: "2026-12-02" };
    const v = await getProfitBreakdown(A.ctx, [est], p, { granularity: "day", compare: "same_weekday" });
    const r = await getOperatingResult(A.ctx, [est], p);
    expect(v.total.line.profitBeforeTax.value).toBe(r.operatingResult.value);
    expect(v.rows.map((x) => x.line.profitBeforeTax.value)).toEqual(["200.00", "200.00"]); // 300 − 100 de loyer chaque jour
    expect(v.rows[0]!.compare).toMatchObject({ period: { from: "2025-12-02", to: "2025-12-02" } });
    expect(v.rows[0]!.compare!.line.revenueHt.value).toBe("100.00");
    expect(v.rows[1]!.compare!.line.revenueHt.value).toBeNull(); // 03/12/2025 : aucune vente, jamais 0
    expect(v.taxes[0]!.current.settings.isDefault).toBe(true);
    expect(v.total.line.tax.value).not.toBeNull();
  });

  it("à l'heure : ventes horodatées de la caisse", async () => {
    const v = await getProfitBreakdown(
      A.ctx,
      [est],
      { from: "2026-12-01", to: "2026-12-31" },
      { granularity: "hour", compare: "none", hourDate: "2026-12-01" },
    );
    expect(v.hourly!.date).toBe("2026-12-01");
    expect(v.hourly!.current.rows.map((x) => [x.hour, x.line.revenueHt.value])).toEqual([
      [12, "200.00"],
      [20, "100.00"],
    ]);
    expect(v.hourly!.current.warnings.join(" ")).toMatch(/Masse salariale du jour : Donnée manquante/);
  });

  it("trop de tranches : message clair", async () => {
    await expect(
      getProfitBreakdown(
        A.ctx,
        [est],
        { from: "2026-01-01", to: "2026-12-31" },
        { granularity: "day", compare: "none" },
      ),
    ).rejects.toBeInstanceOf(ProfitError);
  });

  it("paramètres de l'impôt : enregistrés, audités, isolés par organisation", async () => {
    await saveCorporateTaxSettings(A.ctx, {
      companyId: co,
      reducedRateEligible: false,
      reducedRatePct: "15",
      reducedThreshold: "42 500",
      normalRatePct: "25",
      sourceNote: "cabinet",
    });
    const s = (await corporateTaxSettings(A.ctx, [co])).get(co)!;
    expect(s).toMatchObject({ reducedRateEligible: false, reducedThreshold: "42500", isDefault: false });
    const v = await getProfitBreakdown(
      A.ctx,
      [est],
      { from: "2026-12-01", to: "2026-12-02" },
      { granularity: "day", compare: "none" },
    );
    expect(v.taxes[0]!.current.ratePct).toBe("25");
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "company.tax_settings.save"));
    expect(audit).toHaveLength(1);
    await expect(
      saveCorporateTaxSettings(B.ctx, {
        companyId: co,
        reducedRateEligible: true,
        reducedRatePct: "15",
        reducedThreshold: "42500",
        normalRatePct: "25",
      }),
    ).rejects.toBeInstanceOf(ProfitError);
    await expect(
      getProfitBreakdown(
        B.ctx,
        [est],
        { from: "2026-12-01", to: "2026-12-02" },
        { granularity: "day", compare: "none" },
      ),
    ).rejects.toThrow();
    await resetCorporateTaxSettings(A.ctx, co);
    expect((await corporateTaxSettings(A.ctx, [co])).get(co)!.isDefault).toBe(true);
  });

  it("FIN-010 : taux d'impôt fondé sur l'exercice en cours, identique quelle que soit la fenêtre", async () => {
    const day = await getProfitBreakdown(
      A.ctx,
      [est],
      { from: "2026-12-02", to: "2026-12-02" },
      { granularity: "day", compare: "none" },
    );
    const two = await getProfitBreakdown(
      A.ctx,
      [est],
      { from: "2026-12-01", to: "2026-12-02" },
      { granularity: "day", compare: "none" },
    );
    expect(day.taxes[0]!.current.basis).toEqual({ from: "2026-01-01", to: "2026-12-02" });
    expect(day.taxes[0]!.current.ratePct).toBe(two.taxes[0]!.current.ratePct);
    // Données d'ALTAIR seulement depuis le 01/12/2026 : seuls ces 2 jours sont annualisés, exercice partiel signalé.
    expect(day.taxes[0]!.current).toMatchObject({ covered: { from: "2026-12-01", to: "2026-12-02" }, partial: true });
    expect(day.total.line.tax.formula).toMatch(/exercice en cours couvert par ALTAIR, du 01\/12\/2026 au 02\/12\/2026/);
    expect(day.total.line.tax.warnings.join(" ")).toMatch(
      /Exercice partiel : ALTAIR n'a des ventes que depuis le 01\/12\/2026/,
    );
    expect(day.total.line.tax.reliability).toBe("low");
    // Sans ce correctif, 11 mois sans données comptés comme nuls : bénéfice annualisé ≈ 400 € au lieu de 73 000 €.
    expect(day.taxes[0]!.current.annualisedProfit).toBe("73000.00");
    // Clôture en juin : l'exercice commence le 1er juillet.
    await db
      .update(schema.companies)
      .set({ calendarSettings: { fiscalYearEndMonth: 6, corporateTax: true, dsnDay: null } })
      .where(eq(schema.companies.id, co));
    const june = await getProfitBreakdown(
      A.ctx,
      [est],
      { from: "2026-12-02", to: "2026-12-02" },
      { granularity: "day", compare: "none" },
    );
    expect(june.taxes[0]!.current.basis).toEqual({ from: "2026-07-01", to: "2026-12-02" });
    await db.update(schema.companies).set({ calendarSettings: null }).where(eq(schema.companies.id, co));
  });

  it("NEW-004 : fermeture en début d'exercice après des ventes en décembre = exercice complet, pas « partiel »", async () => {
    const co2 = (await createCompany(A.ctx, { legalName: "Fermeture SAS" })).id;
    const est2 = (await createEstablishment(A.ctx, { companyId: co2, name: "Fermeture Lyon" })).id;
    const csv = [
      "type_ligne;date;heure;reference;categorie;montant_ttc;taux_tva;montant_ht",
      "vente;2025-12-20;12:15;F1;Cuisine;110,00;10;100,00",
      "vente;2026-02-10;12:30;F2;Cuisine;220,00;10;200,00",
    ].join("\n");
    expect(
      (await importSalesFile(A.ctx, { establishmentId: est2, fileName: "f.csv", content: csv, today: "2026-12-03" }))
        .ok,
    ).toBe(true);
    await createExpense(A.ctx, {
      establishmentId: est2,
      category: "rent",
      label: "Loyer fictif",
      periodStart: "2026-02-10",
      periodEnd: "2026-02-10",
      amountHt: "50",
      vatRate: "20",
      dataStatus: "real_unvalidated",
    });
    const v = await getProfitBreakdown(
      A.ctx,
      [est2],
      { from: "2026-02-10", to: "2026-02-10" },
      { granularity: "day", compare: "none" },
    );
    // Fermé du 1er janvier au 9 février (40 jours) alors qu'ALTAIR avait des ventes le 20 décembre : jours comptés.
    expect(v.taxes[0]!.current).toMatchObject({ covered: { from: "2026-01-01", to: "2026-02-10" }, partial: false });
    expect(v.total.line.tax.warnings.join(" ")).not.toMatch(/Exercice partiel/);
  });

  it("C11-132 : une charge saisie change l'impôt tout de suite, même quand la période s'arrête à hier", async () => {
    const jour = addDays(todayParis(), -1);
    const est3 = (await createEstablishment(A.ctx, { companyId: co, name: "Benef Hier" })).id;
    const csv = [
      "type_ligne;date;heure;reference;categorie;montant_ttc;taux_tva;montant_ht",
      `vente;${jour};12:15;H1;Cuisine;1100,00;10;1000,00`,
    ].join("\n");
    const lu = await importSalesFile(A.ctx, {
      establishmentId: est3,
      fileName: "h.csv",
      content: csv,
      today: todayParis(),
    });
    expect(lu.ok).toBe(true);
    const benefice = async () =>
      (await getProfitBreakdown(A.ctx, [est3], { from: jour, to: jour }, { granularity: "day", compare: "none" }))
        .taxes[0]!.current.annualisedProfit;
    // Aucune charge connue : pas de bénéfice estimé, donc pas d'impôt (C19-352).
    expect(await benefice()).toBeNull();
    await createExpense(A.ctx, {
      establishmentId: est3,
      category: "rent",
      label: "Loyer du jour",
      periodStart: jour,
      periodEnd: jour,
      amountHt: "400",
      vatRate: "20",
      dataStatus: "real_unvalidated",
    });
    expect(await benefice()).toBe("219000.00");
  });

  it("FIN-010 : aucune vente sur l'exercice, taux d'impôt « Donnée manquante » et jamais 0", async () => {
    await createExpense(A.ctx, {
      establishmentId: est,
      category: "rent",
      label: "Loyer 2024",
      periodStart: "2024-06-01",
      periodEnd: "2024-06-30",
      amountHt: "300",
      vatRate: "20",
      dataStatus: "real_unvalidated",
    });
    const v = await getProfitBreakdown(
      A.ctx,
      [est],
      { from: "2024-06-01", to: "2024-06-02" },
      { granularity: "day", compare: "none" },
    );
    expect(v.taxes[0]!.current).toMatchObject({ ratePct: null, annualisedProfit: null, annualTax: null });
    expect(v.total.line.tax.value).toBeNull();
    expect(v.total.line.profitAfterTax.value).toBeNull();
  });

  it("droits : un serveur ne voit pas le bénéfice", async () => {
    const W = await makeTenant("Serveur", "staff");
    await expect(
      getProfitBreakdown(W.ctx, [], { from: "2026-12-01", to: "2026-12-02" }, { granularity: "day", compare: "none" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("à l'heure : le service d'un salarié absent ne reçoit aucune charge (C19-105)", async () => {
    const id = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: "Léa",
        birthName: "Fictive",
        contract: {
          kind: "cdi",
          position: "Serveur",
          weeklyHours: "35",
          hourlyRateGross: "13",
          startDate: "2026-11-02",
        },
      })
    ).id;
    await db.insert(schema.shifts).values({
      organizationId: A.org.id,
      establishmentId: est,
      employeeId: id,
      team: "Salle",
      date: "2026-12-01",
      startTime: "08:00",
      endTime: "10:00",
      breakMinutes: 0,
      createdBy: A.ctx.userId,
    });
    const hours = async () =>
      (
        await getProfitBreakdown(
          A.ctx,
          [est],
          { from: "2026-12-01", to: "2026-12-01" },
          { granularity: "hour", compare: "none", hourDate: "2026-12-01" },
        )
      ).hourly!.current.rows.map((x) => x.hour);
    expect(await hours()).toEqual([8, 9, 12, 20]);
    await db.insert(schema.planningAbsences).values({
      organizationId: A.org.id,
      employeeId: id,
      date: "2026-12-01",
      kind: "maladie",
      part: "journee",
      createdBy: A.ctx.userId,
    });
    expect(await hours()).toEqual([12, 20]);
  });
});
