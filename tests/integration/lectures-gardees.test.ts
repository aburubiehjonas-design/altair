/**
 * Lectures d'une année gardées en mémoire (audit vitesse 360°, lot 6). Après CHAQUE ajout, modification ou suppression dans
 * chacune des tables lues, le résultat gardé doit être le même qu'une lecture neuve (dans une transaction, jamais gardée).
 */
import { Client } from "pg";
import { sql, type SQL } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { db, type DB } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { queryPurchaseLines } from "@/lib/services/finance/expenses";
import { yearCounters } from "@/lib/services/finance/month-close";
import { loadOperatingInputs, operatingResultFromInputs } from "@/lib/services/steering/reporting";
import { hourBankBalances } from "@/lib/services/team/hour-bank";
import { payrollCostInputs } from "@/lib/services/team/payroll-cost";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

type Tenant = Awaited<ReturnType<typeof makeTenant>>;
let A: Tenant, B: Tenant;
let est: string, est2: string, estB: string, lea: string, max: string;
const YEAR = { from: "2026-01-01", to: "2026-12-31" };

async function restaurant(t: Tenant, name: string) {
  const co = await createCompany(t.ctx, { legalName: `${name} SAS` });
  return [
    (await createEstablishment(t.ctx, { companyId: co.id, name })).id,
    (await createEstablishment(t.ctx, { companyId: co.id, name: `${name} bis` })).id,
  ] as const;
}
const salarie = async (firstName: string) =>
  (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName,
      birthName: "Exemple",
      contract: { kind: "cdi", startDate: "2026-01-05", position: "Chef", weeklyHours: "39", hourlyRateGross: "14" },
    })
  ).id;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Gardées");
  B = await makeTenant("Voisin");
  [est, est2] = await restaurant(A, "Gardées");
  [estB] = await restaurant(B, "Voisin");
  lea = await salarie("Léa");
  max = await salarie("Max");
});

const run = (q: SQL) => db.execute(q);
const neuf = <T>(f: (dbx: DB) => Promise<T>) => db.transaction((tx) => f(tx as unknown as DB));

/** Joue chaque étape : le résultat gardé change bien, et il est égal à une lecture neuve. */
async function suivre(lire: (dbx?: DB) => Promise<unknown>, etapes: [string, () => SQL][]) {
  let avant = JSON.stringify(await lire());
  for (const [nom, q] of etapes) {
    await run(q());
    const garde = await lire();
    expect(garde, nom).toEqual(await neuf(lire));
    const apres = JSON.stringify(garde);
    expect(apres, `${nom} : le résultat aurait dû changer`).not.toBe(avant);
    avant = apres;
  }
}

/** Lectures des lignes elles-mêmes (la requête d'empreinte ne compte pas). */
async function lecturesDe(table: string, f: () => Promise<unknown>) {
  const spy = vi.spyOn(Client.prototype, "query");
  await f();
  const n = spy.mock.calls
    .map(([q]) => (typeof q === "string" ? q : ((q as unknown as { text?: string })?.text ?? "")))
    .filter((t) => t.includes(`from "${table}"`) && !t.includes("xmin")).length;
  spy.mockRestore();
  return n;
}

describe("masse salariale d'une année", () => {
  const lire = (dbx?: DB) => payrollCostInputs(A.ctx, [est], YEAR, dbx);
  const org = () => A.ctx.organizationId,
    user = () => A.ctx.userId;

  it("suit chaque table lue", async () => {
    await suivre(lire, [
      [
        "shift ajouté",
        () => sql`INSERT INTO shifts (organization_id, establishment_id, employee_id, team, date, start_time, end_time, created_by)
          VALUES (${org()}, ${est}, ${lea}, 'Cuisine', '2026-03-03', '09:00', '15:00', ${user()}), (${org()}, ${est}, ${max}, 'Cuisine', '2026-03-04', '09:00', '15:00', ${user()})`,
      ],
      ["shift modifié", () => sql`UPDATE shifts SET end_time = '16:00' WHERE employee_id = ${lea}`],
      [
        "semaine publiée",
        () =>
          sql`INSERT INTO planning_weeks (organization_id, establishment_id, week_start, published_at) VALUES (${org()}, ${est}, '2026-03-02', now())`,
      ],
      ["shift supprimé", () => sql`DELETE FROM shifts WHERE employee_id = ${max}`],
      [
        "pointages ajoutés",
        () => sql`INSERT INTO clock_events (organization_id, establishment_id, employee_id, kind, at, day, source, created_by)
          VALUES (${org()}, ${est}, ${lea}, 'in', '2026-03-05T09:00:00Z', '2026-03-05', 'manuel', ${user()}), (${org()}, ${est}, ${lea}, 'out', '2026-03-05T13:00:00Z', '2026-03-05', 'manuel', ${user()})`,
      ],
      [
        "pointage annulé",
        () => sql`UPDATE clock_events SET status = 'annule', cancel_reason = 'Erreur' WHERE kind = 'out'`,
      ],
      [
        "prime ajoutée",
        () => sql`INSERT INTO payroll_bonuses (organization_id, establishment_id, employee_id, date, label, amount_gross, created_by)
          VALUES (${org()}, ${est}, ${lea}, '2026-03-05', 'Prime', 100, ${user()})`,
      ],
      ["prime modifiée", () => sql`UPDATE payroll_bonuses SET amount_gross = 120`],
      ["prime supprimée", () => sql`DELETE FROM payroll_bonuses`],
      [
        "paramètres ajoutés",
        () =>
          sql`INSERT INTO payroll_parameters (organization_id, establishment_id, effective_from, created_by) VALUES (${org()}, ${est}, '2026-01-01', ${user()})`,
      ],
      ["contrat modifié", () => sql`UPDATE employee_contracts SET hourly_rate_gross = 15 WHERE employee_id = ${lea}`],
      ["salarié renommé", () => sql`UPDATE employees SET last_name = 'Nouveau' WHERE id = ${lea}`],
      [
        "congé posé",
        () =>
          sql`INSERT INTO planning_absences (organization_id, employee_id, date, kind, created_by) VALUES (${org()}, ${lea}, '2026-03-06', 'conge_paye', ${user()})`,
      ],
      ["congé retiré", () => sql`DELETE FROM planning_absences WHERE employee_id = ${lea}`],
      [
        "heures faites dans l'autre restaurant",
        () => sql`INSERT INTO shifts (organization_id, establishment_id, employee_id, team, date, start_time, end_time, actual_start, actual_end, actual_break_minutes, validated_at, created_by)
          VALUES (${org()}, ${est2}, ${lea}, 'Cuisine', '2026-03-07', '09:00', '15:00', '09:00', '15:00', 0, now(), ${user()})`,
      ],
    ]);
  });

  it("ne relit rien quand rien n'a changé, relit une courte période à chaque fois", async () => {
    await lire();
    expect(await lecturesDe("shifts", lire)).toBe(0);
    const mars = { from: "2026-03-01", to: "2026-03-31" };
    expect(await lecturesDe("shifts", () => payrollCostInputs(A.ctx, [est], mars))).toBeGreaterThan(0);
  });

  it("ne mélange jamais deux organisations", async () => {
    await lire();
    expect((await payrollCostInputs(B.ctx, [est], YEAR)).days).toEqual([]);
    expect((await payrollCostInputs(B.ctx, [estB], YEAR)).days).toEqual([]);
    expect((await lire()).days.length).toBeGreaterThan(0);
  });
});

describe("résultat d'une année, montant seul (taux d'impôt de Bénéfice)", () => {
  const montants = async () => {
    const inp = await loadOperatingInputs(A.ctx, [est], YEAR);
    const v = (p: typeof YEAR, amountOnly: boolean) =>
      operatingResultFromInputs(inp, p, [est], false, { amountOnly }).payrollChargesHt.value;
    const mars = { from: "2026-03-01", to: "2026-03-31" };
    // Deux fois : le second passage relit la masse salariale déjà calculée.
    for (const p of [YEAR, mars, YEAR, mars]) expect(v(p, true)).toBe(v(p, false));
    return v(YEAR, true);
  };

  it("égal au calcul complet, et suit une modification de shift", async () => {
    await run(sql`UPDATE payroll_parameters SET employer_charge_pct = 40`);
    const avant = await montants();
    expect(avant).not.toBeNull();
    expect(await montants()).toBe(avant);
    await run(sql`UPDATE shifts SET actual_end = '17:00' WHERE establishment_id = ${est2}`);
    await run(sql`UPDATE shifts SET end_time = '17:00' WHERE employee_id = ${lea} AND establishment_id = ${est}`);
    expect(await montants()).not.toBe(avant);
  });
});

describe("bande d'heures d'une année", () => {
  const lire = (dbx?: DB) => hourBankBalances(A.ctx, est, "2026-12-20", { includePlanned: true }, dbx);

  it("suit les shifts et les pointages", async () => {
    await suivre(lire, [
      [
        "shift allongé",
        () => sql`UPDATE shifts SET end_time = '18:00' WHERE employee_id = ${lea} AND establishment_id = ${est}`,
      ],
      [
        "pointages ajoutés",
        () => sql`INSERT INTO clock_events (organization_id, establishment_id, employee_id, kind, at, day, source, created_by)
          VALUES (${A.ctx.organizationId}, ${est}, ${lea}, 'in', '2026-03-06T09:00:00Z', '2026-03-06', 'manuel', ${A.ctx.userId}), (${A.ctx.organizationId}, ${est}, ${lea}, 'out', '2026-03-06T13:00:00Z', '2026-03-06', 'manuel', ${A.ctx.userId})`,
      ],
      [
        "pointages annulés",
        () => sql`UPDATE clock_events SET status = 'annule', cancel_reason = 'Erreur' WHERE day = '2026-03-06'`,
      ],
      ["contrat modifié", () => sql`UPDATE employee_contracts SET weekly_hours = 35 WHERE employee_id = ${lea}`],
    ]);
    expect(await lecturesDe("shifts", lire)).toBe(0);
  });
});

describe("compteurs d'une année (Fin de mois)", () => {
  const contrat = () => [{ employeeId: lea, kind: "cdi", weeklyHours: "39", startDate: "2026-01-05", endDate: null }];
  const lire = (dbx: DB = db) => yearCounters(A.ctx, [lea], [], contrat(), "2026-12-31", dbx);
  const org = () => A.ctx.organizationId,
    user = () => A.ctx.userId;

  it("suit les services, les pointages et les absences", async () => {
    await suivre(lire, [
      [
        "semaine de 45 h",
        () => sql`INSERT INTO shifts (organization_id, establishment_id, employee_id, team, date, start_time, end_time, created_by)
          SELECT ${org()}, ${est}, ${lea}, 'Cuisine', d::date, '09:00', '18:00', ${user()} FROM generate_series('2026-06-01'::date, '2026-06-05', '1 day') d`,
      ],
      ["service allongé", () => sql`UPDATE shifts SET end_time = '19:00' WHERE date = '2026-06-01'`],
      [
        "pointages plus courts que prévu",
        () => sql`INSERT INTO clock_events (organization_id, establishment_id, employee_id, kind, at, day, source, created_by)
          VALUES (${org()}, ${est}, ${lea}, 'in', '2026-06-02T07:00:00Z', '2026-06-02', 'manuel', ${user()}), (${org()}, ${est}, ${lea}, 'out', '2026-06-02T14:00:00Z', '2026-06-02', 'manuel', ${user()})`,
      ],
      [
        "pointages annulés",
        () => sql`UPDATE clock_events SET status = 'annule', cancel_reason = 'Erreur' WHERE day = '2026-06-02'`,
      ],
      [
        "congé posé",
        () =>
          sql`INSERT INTO planning_absences (organization_id, employee_id, date, kind, created_by) VALUES (${org()}, ${lea}, '2026-06-03', 'conge_paye', ${user()})`,
      ],
      ["congé retiré", () => sql`DELETE FROM planning_absences WHERE employee_id = ${lea}`],
      ["service supprimé", () => sql`DELETE FROM shifts WHERE date = '2026-06-04'`],
    ]);
    expect(await lecturesDe("shifts", lire)).toBe(0);
  });

  it("un contrat changé compte tout de suite, sans relire l'année", async () => {
    const extra = [{ ...contrat()[0]!, kind: "extra" }];
    expect((await lire()).overtimeYear).toHaveLength(1);
    expect((await yearCounters(A.ctx, [lea], [], extra, "2026-06-30", db)).overtimeYear).toHaveLength(0);
  });
});

describe("achats d'une année", () => {
  const lire = (dbx: DB = db) => queryPurchaseLines(A.ctx, [est], YEAR, dbx);
  const org = () => A.ctx.organizationId,
    user = () => A.ctx.userId;

  it("suit les factures, leurs lignes et les fournisseurs", async () => {
    await run(sql`INSERT INTO suppliers (organization_id, name, created_by) VALUES (${org()}, 'Maraîcher', ${user()})`);
    const f = sql`(SELECT id FROM purchase_invoices WHERE organization_id = ${org()} LIMIT 1)`;
    await suivre(lire, [
      [
        "facture ajoutée",
        () => sql`WITH i AS (INSERT INTO purchase_invoices (organization_id, establishment_id, supplier_id, invoice_number, invoice_date, total_ht, total_vat, total_ttc, created_by)
          SELECT ${org()}, ${est}, id, 'F-1', '2026-03-03', 100, 5.5, 105.5, ${user()} FROM suppliers WHERE organization_id = ${org()} RETURNING id)
          INSERT INTO purchase_invoice_lines (organization_id, invoice_id, position, label, category, quantity, unit, unit_price_ht, vat_rate, line_ht)
          SELECT ${org()}, id, 1, 'Tomates', 'food', 10, 'kg', 10, 5.5, 100 FROM i`,
      ],
      [
        "ligne ajoutée",
        () => sql`INSERT INTO purchase_invoice_lines (organization_id, invoice_id, position, label, category, quantity, unit, unit_price_ht, vat_rate, line_ht)
          VALUES (${org()}, ${f}, 2, 'Basilic', 'food', 1, 'kg', 20, 5.5, 20)`,
      ],
      ["fournisseur renommé", () => sql`UPDATE suppliers SET name = 'Primeur' WHERE organization_id = ${org()}`],
      ["numéro corrigé", () => sql`UPDATE purchase_invoices SET invoice_number = 'F-1 bis'`],
      ["ligne supprimée", () => sql`DELETE FROM purchase_invoice_lines WHERE position = 2`],
      ["facture supprimée", () => sql`DELETE FROM purchase_invoices`],
    ]);
    expect(await lecturesDe("purchase_invoice_lines", lire)).toBe(0);
  });
});
