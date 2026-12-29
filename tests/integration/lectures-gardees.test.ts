/**
 * Lectures d'une année gardées en mémoire (audit vitesse 360°, lot 6). Après CHAQUE ajout, modification ou suppression dans
 * chacune des tables lues, le résultat gardé doit être le même qu'une lecture neuve (dans une transaction, jamais gardée).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { sql, type SQL } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { db, type DB } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { LectureParPortee, TABLES_SUIVIES, empreinteDe, empreintesPar, purgeOldMarks } from "@/lib/cache/empreinte";
import { dailySales } from "@/lib/services/finance/cash-position-ventes";
import { withTenant } from "@/lib/db/tenant";
import { dailyActuals } from "@/lib/services/finance/forecast";
import { bestSellersUnchecked, socialInsights, ticketsByHourUnchecked } from "@/lib/services/marketing/social-insights";
import { listTickets } from "@/lib/services/finance/sales-detail";
import { getServerProductivity } from "@/lib/services/team/server-productivity";
import { importSalesFile, listSalesTotals, revertImport } from "@/lib/services/finance/sales";
import { jourParis } from "@/lib/format/date-heure";
import { debutDuCourant, morceaux } from "@/lib/cache/morceaux";
import { addDays, mondayOf } from "@/lib/team/planning";
import { computePayrollEstimate } from "@/lib/finance";
import { soldQuantitiesUnchecked } from "@/lib/services/purchasing/sales-recipes";
import { purchasedQuantitiesUnchecked } from "@/lib/services/purchasing/stocks-mouvements";
import { recipeGraphMaps } from "@/lib/services/purchasing/recipes-graphe";
import { lastPricesUnchecked } from "@/lib/services/purchasing/stock-prix";
import { purchaseDocHeaders, queryPurchaseLines } from "@/lib/services/finance/expenses";
import { yearCounters } from "@/lib/services/finance/month-close-annee";
import { deliveriesWithoutInvoiceUnchecked } from "@/lib/services/purchasing/uninvoiced-deliveries";
import { getOperatingResult, goodsAndRevenue } from "@/lib/services/steering/reporting";
import { getSalesMetrics, getTicketMetrics } from "@/lib/services/steering/reporting-ventes";
import { loadOperatingInputs, validatedInventorySnapshots } from "@/lib/services/steering/reporting-entrees";
import { operatingResultFromInputs } from "@/lib/services/steering/reporting-resultat";
import { orderControlBoard } from "@/lib/services/purchasing/order-control";
import { supplierRatings } from "@/lib/services/purchasing/supplier-rating";
import { payrollToConfirm } from "@/lib/services/team/payroll";
import { getPayrollTracking, getPayrollTrackingUntil } from "@/lib/services/team/payroll-tracking";
import { listTrackedItems } from "@/lib/services/purchasing/purchases-analyse";
import { platformPaidSales } from "@/lib/services/purchasing/fee-rules";
import { allergenDishesUnchecked } from "@/lib/services/haccp/allergen-matrix";
import { leaveBalancesFor, leaveCounters } from "@/lib/services/team/leave";
import { hourlySalesUnchecked } from "@/lib/services/administratif/administratif-objectifs";
import { dailySales as ventesParJour } from "@/lib/services/finance/goal-pace";
import { hourBankBalances } from "@/lib/services/team/hour-bank";
import { presenceMonths } from "@/lib/services/team/presence-sheet";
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

/** Même base sous un autre objet : jamais gardé, sans transaction (pour une lecture qui lance plusieurs requêtes à la fois). */
const horsMemoire = <T>(f: (dbx: DB) => Promise<T>) => f(Object.create(db) as DB);

/** Joue chaque étape : le résultat gardé change bien, et il est égal à une lecture neuve. */
async function suivre(lire: (dbx?: DB) => Promise<unknown>, etapes: [string, () => SQL][], relire = neuf) {
  let avant = JSON.stringify(await lire());
  for (const [nom, q] of etapes) {
    await run(q());
    const garde = await lire();
    expect(garde, nom).toEqual(await relire(lire));
    const apres = JSON.stringify(garde);
    expect(apres, `${nom} : le résultat aurait dû changer`).not.toBe(avant);
    avant = apres;
  }
}

const vente = (org: string, user: string, e: string, day: string, ht: number) =>
  sql`WITH b AS (INSERT INTO sales_import_batches (organization_id, establishment_id, source, file_name, file_sha256, row_count, total_ht, total_ttc, period_from, period_to, status, imported_by)
      VALUES (${org}, ${e}, 'csv', 'essai.csv', ${`v${e}${day}${ht}`}, 1, ${ht}, ${ht}, ${day}, ${day}, 'completed', ${user}) RETURNING id)
    INSERT INTO sales_entries (organization_id, establishment_id, batch_id, ticket_ref, business_date, amount_ht, vat_amount, amount_ttc, vat_rate, row_hash, data_status, category, sold_time, server_name)
    SELECT ${org}, ${e}, id, 'T1', ${day}, ${ht}, 0, ${ht}, 0, ${`v${e}${day}${ht}`}, 'real_unvalidated', 'Plats', '12:30', 'Marc' FROM b`;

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

  it("un shift du jour ne fait relire que les semaines en cours, avec la même estimation (C10-124)", async () => {
    const today = jourParis(),
      PERIODE = { from: addDays(today, -150), to: today };
    const shift = (day: string, fin: string) =>
      sql`INSERT INTO shifts (organization_id, establishment_id, employee_id, team, date, start_time, end_time, validated_at, meals, created_by)
        VALUES (${org()}, ${est}, ${lea}, 'Cuisine', ${day}, '09:00', ${fin}, now(), 1, ${user()})`;
    const estimer = async (dbx?: DB) => {
      const { days, ...reste } = await payrollCostInputs(A.ctx, [est], PERIODE, dbx);
      return computePayrollEstimate({
        ...reste,
        days: [...days].sort((a, b) => a.date.localeCompare(b.date)),
        period: PERIODE,
        establishmentIds: [est],
        payrollCharges: [],
        withDetail: true,
        isDemo: false,
      });
    };
    const chiffres = (e: Awaited<ReturnType<typeof estimer>>) =>
      JSON.parse(JSON.stringify(e, (k, v) => (k === "computedAt" ? null : v)));
    // Six jours de 9 h à 20 h la même semaine, il y a longtemps : des heures supplémentaires dans le premier morceau.
    const lundi = mondayOf(addDays(today, -120));
    for (let i = 0; i < 6; i++) await run(shift(addDays(lundi, i), "20:00"));
    await run(shift(today, "15:00"));
    const deuxMorceaux = await lecturesDe("employee_contracts", estimer);
    expect(deuxMorceaux).toBeGreaterThan(0);
    expect(chiffres(await estimer())).toEqual(chiffres(await neuf(estimer)));
    await run(sql`UPDATE shifts SET end_time = '17:00' WHERE employee_id = ${lea} AND date = ${today}`);
    let vu: Awaited<ReturnType<typeof estimer>> | undefined;
    expect(await lecturesDe("employee_contracts", async () => (vu = await estimer()))).toBe(deuxMorceaux / 2);
    expect(chiffres(vu!)).toEqual(chiffres(await neuf(estimer)));
    expect(vu!.grossHt.value).not.toBeNull();
    await run(sql`DELETE FROM shifts WHERE employee_id = ${lea}`);
  });

  it("un pointage du jour garde la paie des mois finis, une correction ancienne la refait (C10-129)", async () => {
    const today = jourParis(),
      PERIODE = { from: `${addDays(today, -150).slice(0, 7)}-01`, to: today };
    const vieux = addDays(PERIODE.from, 9);
    const MOIS = { from: PERIODE.from, to: addDays(PERIODE.from, 27) };
    const shift = (day: string) =>
      sql`INSERT INTO shifts (organization_id, establishment_id, employee_id, team, date, start_time, end_time, validated_at, created_by)
        VALUES (${org()}, ${est}, ${lea}, 'Cuisine', ${day}, '09:00', '15:00', now(), ${user()})`;
    await run(shift(vieux));
    await run(shift(today));
    const paie = async (periode: typeof MOIS, dbx?: DB) =>
      operatingResultFromInputs(await loadOperatingInputs(A.ctx, [est], PERIODE, dbx), periode, [est], true)
        .payrollGross;
    const chiffres = (e: Awaited<ReturnType<typeof paie>>) =>
      JSON.parse(JSON.stringify(e, (k, v) => (k === "computedAt" ? null : v)));
    const mois = await paie(MOIS),
      entier = await paie(PERIODE);
    await run(sql`UPDATE shifts SET end_time = '17:00' WHERE employee_id = ${lea} AND date = ${today}`);
    // L'année demandée deux fois (résultat, puis taux d'impôt) : un seul calcul.
    expect((await paie(PERIODE)).evidence).toBe((await paie(PERIODE)).evidence);
    // Mois fini : le même objet, pas un nouveau calcul. La période entière, elle, compte les deux heures de plus.
    expect((await paie(MOIS)).evidence).toBe(mois.evidence);
    expect((await paie(PERIODE)).value).not.toBe(entier.value);
    expect(chiffres(await paie(PERIODE))).toEqual(chiffres(await horsMemoire((dbx) => paie(PERIODE, dbx))));
    await run(sql`UPDATE shifts SET end_time = '18:00' WHERE employee_id = ${lea} AND date = ${vieux}`);
    const corrige = await paie(MOIS);
    expect(corrige.value).not.toBe(mois.value);
    expect(chiffres(corrige)).toEqual(chiffres(await horsMemoire((dbx) => paie(MOIS, dbx))));
    await run(sql`DELETE FROM shifts WHERE employee_id = ${lea}`);
  });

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

  it("ne relit rien quand rien n'a changé, une courte période non plus", async () => {
    await lire();
    expect(await lecturesDe("shifts", lire)).toBe(0);
    const mars = { from: "2026-03-01", to: "2026-03-31" };
    const unMois = () => payrollCostInputs(A.ctx, [est], mars);
    expect(await lecturesDe("shifts", unMois)).toBeGreaterThan(0);
    expect(await lecturesDe("shifts", unMois)).toBe(0);
    expect(await unMois()).toEqual(await neuf((dbx) => payrollCostInputs(A.ctx, [est], mars, dbx)));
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

describe("résultat estimé (C10-098)", () => {
  /** Tout le résultat, sauf l'heure de calcul : celle d'un résultat gardé est celle de son calcul. */
  const lire = async (dbx?: DB) =>
    JSON.parse(
      JSON.stringify(await getOperatingResult(A.ctx, [est], YEAR, dbx), (k, v: unknown) =>
        k === "computedAt" ? undefined : v,
      ),
    ) as unknown;

  it("rien n'a changé : pas de nouveau calcul", async () => {
    const un = await getOperatingResult(A.ctx, [est], YEAR);
    expect(await getOperatingResult(A.ctx, [est], YEAR)).toBe(un);
    expect(await getOperatingResult(A.ctx, [est2], YEAR)).not.toBe(un);
  });

  it("sans les salaires : mêmes ventes, couverts et autres charges, aucune heure lue (C10-121)", async () => {
    const entier = await getOperatingResult(A.ctx, [est], YEAR);
    const sans = await getOperatingResult(A.ctx, [est], YEAR, undefined, { sansSalaires: true });
    const utile = (r: typeof sans) =>
      JSON.stringify(
        [
          r.revenueHt,
          r.covers,
          r.averageTicketTtc,
          r.chargesByCategory.filter((c) => c.category === "cleaning_maintenance"),
        ],
        (k, v: unknown) => (k === "computedAt" ? undefined : v),
      );
    expect(utile(sans)).toBe(utile(entier));
    const minutes = (r: typeof sans) =>
      r.payrollMethod.detail.flatMap((x) => Object.values(x.hours)).reduce((a, n) => a + n, 0);
    expect(minutes(entier)).toBeGreaterThan(0);
    expect(minutes(sans)).toBe(0);
  });

  it("achats et ventes seuls : gardés, et suivent une facture (tour 111)", async () => {
    const lire = (dbx?: DB) => goodsAndRevenue(A.ctx, [est], YEAR, dbx);
    const avant = await lire();
    expect(await lire()).toBe(avant);
    await run(
      sql`INSERT INTO suppliers (organization_id, name, created_by) VALUES (${A.ctx.organizationId}, 'Essai 111', ${A.ctx.userId})`,
    );
    await run(sql`WITH i AS (INSERT INTO purchase_invoices (organization_id, establishment_id, supplier_id, invoice_number, invoice_date, total_ht, total_vat, total_ttc, created_by)
        SELECT ${A.ctx.organizationId}, ${est}, id, 'F-111-A', '2026-03-03', 100, 5.5, 105.5, ${A.ctx.userId} FROM suppliers WHERE name = 'Essai 111' RETURNING id)
      INSERT INTO purchase_invoice_lines (organization_id, invoice_id, position, label, category, quantity, unit, unit_price_ht, vat_rate, line_ht)
      SELECT ${A.ctx.organizationId}, id, 1, 'Tomates', 'food', 10, 'kg', 10, 5.5, 100 FROM i`);
    const apres = await lire();
    expect(apres.chargesByCategory).not.toEqual(avant.chargesByCategory);
    expect(apres.chargesByCategory).toEqual((await neuf(lire)).chargesByCategory);
    await run(sql`DELETE FROM purchase_invoices WHERE invoice_number = 'F-111-A'`);
    await run(sql`DELETE FROM suppliers WHERE name = 'Essai 111'`);
    expect((await lire()).chargesByCategory).toEqual(avant.chargesByCategory);
  });

  it("suit les charges et les biens", async () => {
    const org = A.ctx.organizationId,
      user = A.ctx.userId;
    const charge = (label: string, ht: number) => sql`INSERT INTO expense_entries
      (organization_id, establishment_id, category, label, period_start, period_end, amount_ht, vat_rate, vat_amount, amount_ttc, data_status, created_by)
      VALUES (${org}, ${est}, 'rent', ${label}, '2026-03-01', '2026-03-31', ${ht}, 0, 0, ${ht}, 'real_validated', ${user})`;
    await suivre(lire, [
      ["charge ajoutée", () => charge("Loyer exemple", 1000)],
      ["autre charge", () => charge("Assurance exemple", 200)],
      [
        "bien ajouté",
        () => sql`INSERT INTO fixed_assets
          (organization_id, establishment_id, label, category, financing, acquired_on, amount_ht, useful_life_months, created_by)
          VALUES (${org}, ${est}, 'Four exemple', 'materiel_cuisine', 'achat', '2026-01-01', 1200, 60, ${user})`,
      ],
      ["bien modifié", () => sql`UPDATE fixed_assets SET useful_life_months = 48`],
      [
        "charge supprimée",
        () => sql`UPDATE expense_entries SET deleted_at = now(), deleted_by = ${user}, deletion_reason = 'Exemple'`,
      ],
      ["bien supprimé", () => sql`DELETE FROM fixed_assets`],
    ]);
  });
});

describe("ventes par plateforme et inventaires validés (C10-100)", () => {
  it("lignes de paiement : suivent l'import, son annulation et un second import", async () => {
    const lire = (dbx?: DB) => platformPaidSales(A.ctx, [est2], YEAR, ["CB"], dbx);
    const importer = async (fileName: string, content: string) => {
      const r = await importSalesFile(A.ctx, { establishmentId: est2, fileName, content, today: "2026-11-29" });
      if (!r.ok) throw new Error(JSON.stringify(r.errors));
      return r.batchId;
    };
    const fichier = readFileSync(path.join(import.meta.dirname, "../fixtures/ventes-v2.csv"), "utf8");
    expect(await lire()).toEqual([]);
    const lot = await importer("ventes.csv", fichier);
    const pleine = await lire();
    expect(pleine.length).toBeGreaterThan(0);
    expect(pleine).toEqual(await neuf(lire));
    expect(await lire()).toBe(pleine);
    await revertImport(A.ctx, lot, "Essai annulé");
    expect(await lire()).toEqual([]);
    const bis = await importer("ventes-bis.csv", fichier);
    expect(await lire()).toEqual(pleine);
    await revertImport(A.ctx, bis, "Essai annulé");
  });

  it("valeur des inventaires : suit une validation et le poste d'un produit", async () => {
    const org = A.ctx.organizationId,
      user = A.ctx.userId;
    const lire = (dbx?: DB) => validatedInventorySnapshots(A.ctx, [est], YEAR, dbx);
    const inventaire = async (jour: string, valeur: string) => {
      await run(sql`WITH p AS (INSERT INTO purchase_items (organization_id, name, unit, category) VALUES (${org}, ${`Riz ${jour}`}, 'kg', 'food') RETURNING id),
        i AS (INSERT INTO inventories (organization_id, establishment_id, count_date, created_by) VALUES (${org}, ${est}, ${jour}, ${user}) RETURNING id)
        INSERT INTO inventory_lines (organization_id, inventory_id, item_id, quantity, unit_cost, value) SELECT ${org}, i.id, p.id, 1, ${valeur}, ${valeur} FROM p, i`);
    };
    const valider = (jour: string) => sql`UPDATE inventories SET status = 'validated' WHERE count_date = ${jour}`;
    await inventaire("2026-02-01", "10");
    await inventaire("2026-05-01", "25");
    await suivre(lire, [
      ["premier validé", () => valider("2026-02-01")],
      ["second validé", () => valider("2026-05-01")],
      ["poste changé", () => sql`UPDATE purchase_items SET category = 'beverage' WHERE name = 'Riz 2026-05-01'`],
    ]);
    expect(await lecturesDe("inventory_lines", lire)).toBe(0);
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

describe("compteurs de congés (C10-148)", () => {
  it("le calcul ne repart que pour le salarié qui a changé", async () => {
    const lire = async () =>
      new Map(
        (await leaveCounters(A.ctx, { establishmentIds: [est], today: "2026-11-20" })).map((r) => [r.employee.id, r]),
      );
    const avant = await lire(),
      encore = await lire();
    expect(encore.get(lea)!.cp).toBe(avant.get(lea)!.cp);
    await run(
      sql`INSERT INTO planning_absences (organization_id, employee_id, date, kind, created_by) VALUES (${A.ctx.organizationId}, ${lea}, '2026-11-17', 'conge_paye', ${A.ctx.userId})`,
    );
    const apres = await lire();
    expect(apres.get(lea)!.cp.total).not.toBe(avant.get(lea)!.cp.total);
    expect(apres.get(max)!.cp).toBe(avant.get(max)!.cp);
    await run(sql`DELETE FROM planning_absences WHERE date = '2026-11-17'`);
    expect((await lire()).get(lea)!.cp).toEqual(avant.get(lea)!.cp);
  });
});

describe("repos compensateur depuis l'embauche", () => {
  const lire = (dbx?: DB) => leaveBalancesFor(A.ctx, [lea, max], dbx).then((m) => [...m]);

  it("suit les services validés et les pointages, sans relire l'historique ensuite", async () => {
    await run(sql`INSERT INTO leave_settings (organization_id, establishment_id, overtime_as_rest, updated_by)
      VALUES (${A.ctx.organizationId}, ${est}, true, ${A.ctx.userId})
      ON CONFLICT (establishment_id) DO UPDATE SET overtime_as_rest = true`);
    const service = (
      jour: string,
    ) => sql`INSERT INTO shifts (organization_id, establishment_id, employee_id, team, date,
        start_time, end_time, actual_start, actual_end, actual_break_minutes, validated_at, created_by)
      VALUES (${A.ctx.organizationId}, ${est}, ${max}, 'Cuisine', ${jour}, '08:00', '18:00', '08:00', '18:00', 0, now(), ${A.ctx.userId})`;
    for (const jour of ["2026-02-02", "2026-02-03", "2026-02-04", "2026-02-05"]) await run(service(jour));
    await suivre(
      lire,
      [
        ["cinquième service : heures supplémentaires", () => service("2026-02-06")],
        [
          "heures réelles corrigées",
          () => sql`UPDATE shifts SET actual_end = '17:00' WHERE employee_id = ${max} AND date = '2026-02-06'`,
        ],
        [
          "jour pointé sans service",
          () => sql`INSERT INTO clock_events (organization_id, establishment_id, employee_id, kind, at, day, source, created_by)
          VALUES (${A.ctx.organizationId}, ${est}, ${max}, 'in', '2026-02-07T09:00:00Z', '2026-02-07', 'manuel', ${A.ctx.userId}), (${A.ctx.organizationId}, ${est}, ${max}, 'out', '2026-02-07T13:00:00Z', '2026-02-07', 'manuel', ${A.ctx.userId})`,
        ],
        ["service retiré", () => sql`DELETE FROM shifts WHERE employee_id = ${max} AND date = '2026-02-06'`],
      ],
      horsMemoire,
    );
    expect(await lecturesDe("shifts", lire)).toBe(0);
    expect(await lecturesDe("clock_events", lire)).toBe(0);
    await run(
      sql`UPDATE clock_events SET status = 'annule', cancel_reason = 'Essai' WHERE employee_id = ${max} AND day = '2026-02-07'`,
    );
    await run(sql`DELETE FROM shifts WHERE employee_id = ${max} AND date BETWEEN '2026-02-02' AND '2026-02-06'`);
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

describe("présences d'un an du dossier de contrôle (C10-064)", () => {
  const MOIS = ["2026-07", "2026-08"];
  const lire = (dbx?: DB) =>
    presenceMonths(A.ctx, est, MOIS, new Date("2026-08-20T12:00:00Z"), dbx).then((m) =>
      [...m].sort(([a], [b]) => a.localeCompare(b)),
    );
  const org = () => A.ctx.organizationId,
    user = () => A.ctx.userId;

  it("suit chaque table lue", async () => {
    const signer = (debut: string, fin: string, periode: string) =>
      sql`INSERT INTO planning_signatures (organization_id, establishment_id, employee_id, period, week_start, period_end, content_hash, signature_png)
        VALUES (${org()}, ${est}, ${lea}, ${periode}, ${debut}, ${fin}, 'ancien', '\\x00'::bytea)`;
    await suivre(
      lire,
      [
        [
          "services ajoutés, dont un le premier jour d'une semaine à cheval",
          () => sql`INSERT INTO shifts (organization_id, establishment_id, employee_id, team, date, start_time, end_time, created_by)
            SELECT ${org()}, ${est}, ${lea}, 'Cuisine', d::date, '09:00', '15:00', ${user()}
            FROM unnest(ARRAY['2026-07-01', '2026-07-02', '2026-08-03']) d`,
        ],
        [
          "jour pointé",
          () => sql`INSERT INTO clock_events (organization_id, establishment_id, employee_id, kind, at, day, source, created_by)
            VALUES (${org()}, ${est}, ${lea}, 'in', '2026-07-02T07:00:00Z', '2026-07-02', 'manuel', ${user()})`,
        ],
        [
          "pointage annulé",
          () => sql`UPDATE clock_events SET status = 'annule', cancel_reason = 'Erreur' WHERE day = '2026-07-02'`,
        ],
        ["mois signé puis planning différent", () => signer("2026-07-01", "2026-07-31", "mois")],
        ["signature retirée", () => sql`DELETE FROM planning_signatures WHERE employee_id = ${lea}`],
        [
          "congé posé",
          () =>
            sql`INSERT INTO planning_absences (organization_id, employee_id, date, kind, created_by) VALUES (${org()}, ${lea}, '2026-07-02', 'conge_paye', ${user()})`,
        ],
      ],
      horsMemoire,
    );
    await run(sql`UPDATE employee_contracts SET end_date = '2026-07-31' WHERE employee_id = ${lea}`);
    await suivre(
      lire,
      [["salarié parti", () => sql`UPDATE employees SET archived_at = now() WHERE id = ${lea}`]],
      horsMemoire,
    );
    await suivre(
      lire,
      [
        [
          "départ repoussé",
          () => sql`UPDATE employee_contracts SET end_date = '2026-08-31' WHERE employee_id = ${lea}`,
        ],
      ],
      horsMemoire,
    );
  });

  it("ne relit rien ensuite, et un nouveau jour compte tout de suite", async () => {
    await lire();
    expect(await lecturesDe("shifts", lire)).toBe(0);
    expect(await lecturesDe("clock_events", lire)).toBe(0);
    const le = (jour: string) => presenceMonths(A.ctx, est, MOIS, new Date(`${jour}T12:00:00Z`));
    const manque = async (jour: string) => (await le(jour)).get(lea)!.find((m) => m.month === "2026-08")!.daysMissing;
    expect(await manque("2026-08-03")).toBe(0);
    expect(await manque("2026-08-04")).toBe(1);
  });

  it("le résultat rendu peut être modifié sans toucher à celui gardé", async () => {
    const avant = JSON.stringify(await lire());
    for (const [, mois] of await lire()) mois.pop();
    expect(JSON.stringify(await lire())).toBe(avant);
    await run(sql`UPDATE employees SET archived_at = NULL WHERE id = ${lea}`);
    await run(sql`UPDATE employee_contracts SET end_date = NULL WHERE employee_id = ${lea}`);
    await run(sql`DELETE FROM planning_absences WHERE employee_id = ${lea} AND date = '2026-07-02'`);
    await run(sql`DELETE FROM shifts WHERE employee_id = ${lea} AND date BETWEEN '2026-07-01' AND '2026-08-31'`);
  });
});

describe("heures gardées par salarié", () => {
  it("un départ fait relire ses services : fiche archivée, contrat terminé (C02-179)", async () => {
    const memoire = new LectureParPortee<number>(["shifts"], 10, true);
    let relus: string[] = [];
    const lire = async () => {
      relus = [];
      await memoire.lire(db, A.ctx.organizationId, "essai", [lea, max], async (ids) => {
        relus = ids;
        return new Map(ids.map((id) => [id, 1]));
      });
      return relus;
    };
    expect(await lire()).toHaveLength(2);
    expect(await lire()).toEqual([]);
    await run(sql`UPDATE employee_contracts SET end_date = '2026-06-30' WHERE employee_id = ${max}`);
    expect(await lire()).toEqual([max]);
    await run(sql`UPDATE employees SET archived_at = now() WHERE id = ${max}`);
    expect(await lire()).toEqual([max]);
    expect(await lire()).toEqual([]);
    await run(sql`UPDATE employees SET archived_at = NULL WHERE id = ${max}`);
    await run(sql`UPDATE employee_contracts SET end_date = NULL WHERE employee_id = ${max}`);
  });
});

describe("heures à confirmer du mois (C10-130)", () => {
  it("suivent le planning, les pointages, les absences, le contrat et le nom", async () => {
    const org = A.ctx.organizationId,
      user = A.ctx.userId;
    const lire = (dbx?: DB) => payrollToConfirm(A.ctx, est2, "2026-09", dbx);
    const qui = sql`(SELECT id FROM employees WHERE organization_id = ${org} AND first_name = 'Zoé')`;
    await createEmployee(A.ctx, {
      establishmentId: est2,
      team: "Salle",
      firstName: "Zoé",
      birthName: "Exemple",
      contract: { kind: "cdi", startDate: "2026-01-05", position: "Chef", weeklyHours: "39", hourlyRateGross: "14" },
    });
    const service = (jour: string) =>
      sql`INSERT INTO shifts (organization_id, establishment_id, employee_id, team, date, start_time, end_time, created_by)
        VALUES (${org}, ${est2}, ${qui}, 'Salle', ${jour}, '10:00', '14:00', ${user})`;
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-09-20T10:00:00Z") });
    try {
      await suivre(lire, [
        ["service prévu", () => service("2026-09-07")],
        ["deuxième service", () => service("2026-09-08")],
        [
          "arrivée pointée, à valider",
          () => sql`INSERT INTO clock_events (organization_id, establishment_id, employee_id, day, kind, at, source, status, created_by)
            VALUES (${org}, ${est2}, ${qui}, '2026-09-08', 'in', '2026-09-08T08:00:00Z', 'manuel', 'a_valider', ${user})`,
        ],
        ["pointage validé", () => sql`UPDATE clock_events SET status = 'ok' WHERE day = '2026-09-08'`],
        [
          "absence",
          () => sql`INSERT INTO planning_absences (organization_id, employee_id, date, kind, created_by)
            VALUES (${org}, ${qui}, '2026-09-07', 'maladie', ${user})`,
        ],
        ["absence retirée", () => sql`DELETE FROM planning_absences WHERE date = '2026-09-07'`],
        ["nom corrigé", () => sql`UPDATE employees SET last_name = 'Modèle' WHERE id = ${qui}`],
        ["service déplacé hors du mois", () => sql`UPDATE shifts SET date = '2026-11-08' WHERE date = '2026-09-08'`],
      ]);
      expect(await lecturesDe("shifts", lire)).toBe(0);
      // Un service du 21 n'est « à confirmer » que le lendemain : le résultat gardé la veille ne sert plus.
      await run(service("2026-09-21"));
      const veille = await lire();
      vi.setSystemTime(new Date("2026-09-22T10:00:00Z"));
      expect((await lire())[0]!.plannedPast).toBe(veille[0]!.plannedPast + 1);
    } finally {
      vi.useRealTimers();
    }
    await run(sql`DELETE FROM shifts WHERE establishment_id = ${est2}`);
  });
});

describe("ventes par jour du rythme de l'objectif (C10-145)", () => {
  it("suivent un import, et ne sont relues que si une vente du mois change", async () => {
    const org = A.ctx.organizationId;
    const lire = (dbx: DB = db) => ventesParJour(A.ctx, est, "2025-10-01", "2025-10-31", dbx);
    await suivre(lire, [
      ["import", () => vente(org, A.ctx.userId, est, "2025-10-06", 120)],
      ["second jour", () => vente(org, A.ctx.userId, est, "2025-10-07", 80)],
    ]);
    expect(await lecturesDe("sales_entries", lire)).toBe(0);
    // Une vente d'un autre mois ne la refait pas.
    await run(vente(org, A.ctx.userId, est, "2025-12-02", 10));
    expect(await lecturesDe("sales_entries", lire)).toBe(0);
    expect(await lire()).toHaveLength(2);
    // Les mêmes ventes par jour de semaine et par heure.
    const heures = (dbx: DB = db) => hourlySalesUnchecked(A.ctx, { id: est }, "2025-10-01", "2025-10-31", dbx);
    await suivre(heures, [["troisième jour", () => vente(org, A.ctx.userId, est, "2025-10-08", 40)]]);
    expect(await lecturesDe("sales_entries", heures)).toBe(0);
  });
});

describe("serveurs et productivité (tour 117)", () => {
  it("suit ventes, heures, associations et salariés, et n'est refait que si une ligne change", async () => {
    const org = A.ctx.organizationId,
      user = A.ctx.userId,
      AVRIL = { from: "2026-04-01", to: "2026-04-30" };
    const lire = (dbx?: DB) => getServerProductivity(A.ctx, [est, est2], AVRIL, dbx);
    await createEmployee(A.ctx, {
      establishmentId: est2,
      team: "Salle",
      firstName: "Zoé",
      birthName: "Modèle",
      contract: { kind: "cdi", startDate: "2026-01-05", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" },
    });
    const qui = sql`(SELECT id FROM employees WHERE organization_id = ${org} AND first_name IN ('Zoé', 'Marc') AND birth_name = 'Modèle')`;
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-05-02T10:00:00Z") });
    try {
      await suivre(
        lire,
        [
          ["vente", () => vente(org, user, est2, "2026-04-07", 300)],
          ["vente de l'autre restaurant", () => vente(org, user, est, "2026-04-08", 90)],
          [
            "serveur associé",
            () => sql`INSERT INTO sales_server_links (organization_id, establishment_id, server_key, server_label, employee_id, created_by)
              VALUES (${org}, ${est2}, 'marc', 'Marc', ${qui}, ${user})`,
          ],
          [
            "heures faites",
            () => sql`INSERT INTO shifts (organization_id, establishment_id, employee_id, team, date, start_time, end_time, validated_at, created_by)
              VALUES (${org}, ${est2}, ${qui}, 'Salle', '2026-04-07', '10:00', '15:00', now(), ${user})`,
          ],
          [
            "heures corrigées",
            () => sql`UPDATE shifts SET end_time = '18:00' WHERE date = '2026-04-07' AND employee_id = ${qui}`,
          ],
          ["nom corrigé", () => sql`UPDATE employees SET first_name = 'Marc' WHERE id = ${qui}`],
          [
            "« pas un salarié »",
            () => sql`UPDATE sales_server_links SET employee_id = NULL WHERE establishment_id = ${est2}`,
          ],
          ["association retirée", () => sql`DELETE FROM sales_server_links WHERE establishment_id = ${est2}`],
          ["vente retirée", () => sql`DELETE FROM sales_entries WHERE business_date = '2026-04-07'`],
        ],
        horsMemoire,
      );
      expect(await lecturesDe("sales_entries", lire)).toBe(0);
      // Un seul des deux restaurants : jamais le tableau gardé du groupe.
      expect((await getServerProductivity(A.ctx, [est2], AVRIL)).rows).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("suivi de la masse salariale (tour 110)", () => {
  it("suit chaque table lue, et n'est refait que si une ligne change", async () => {
    const org = A.ctx.organizationId,
      user = A.ctx.userId,
      SEPT = { from: "2026-09-01", to: "2026-09-30" };
    const lire = async (dbx?: DB) => [
      await getPayrollTracking(A.ctx, est2, SEPT, "2026-09-20", dbx),
      await getPayrollTrackingUntil(A.ctx, est2, SEPT, "2026-09-15", "2026-09-20", dbx),
    ];
    const qui = sql`(SELECT id FROM employees WHERE organization_id = ${org} AND first_name = 'Ali')`;
    await createEmployee(A.ctx, {
      establishmentId: est2,
      team: "Salle",
      firstName: "Ali",
      birthName: "Exemple",
      contract: { kind: "cdi", startDate: "2026-01-05", position: "Chef", weeklyHours: "39", hourlyRateGross: "14" },
    });
    const service = (e: string, jour: string) =>
      sql`INSERT INTO shifts (organization_id, establishment_id, employee_id, team, date, start_time, end_time, validated_at, created_by)
        VALUES (${org}, ${e}, ${qui}, 'Salle', ${jour}, '08:00', '19:00', now(), ${user})`;
    // L'heure du calcul est figée : une lecture neuve porterait sinon une autre heure.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-09-20T10:00:00Z") });
    try {
      await suivre(
        lire,
        [
          ["service validé", () => service(est2, "2026-09-07")],
          [
            "deux jours de plus",
            () =>
              sql`${service(est2, "2026-09-10")}, (${org}, ${est2}, ${qui}, 'Salle', '2026-09-11', '08:00', '19:00', now(), ${user})`,
          ],
          ["service dans l'autre restaurant : heures supplémentaires", () => service(est, "2026-09-08")],
          [
            "arrivée pointée, à valider",
            () => sql`INSERT INTO clock_events (organization_id, establishment_id, employee_id, day, kind, at, source, status, created_by)
              VALUES (${org}, ${est2}, ${qui}, '2026-09-14', 'in', '2026-09-14T08:00:00Z', 'manuel', 'a_valider', ${user}),
                (${org}, ${est2}, ${qui}, '2026-09-14', 'out', '2026-09-14T12:00:00Z', 'manuel', 'a_valider', ${user})`,
          ],
          [
            "congé payé",
            () => sql`INSERT INTO planning_absences (organization_id, employee_id, date, kind, created_by)
              VALUES (${org}, ${qui}, '2026-09-09', 'conge_paye', ${user})`,
          ],
          [
            "prime",
            () => sql`INSERT INTO payroll_bonuses (organization_id, establishment_id, employee_id, date, label, amount_gross, created_by)
              VALUES (${org}, ${est2}, ${qui}, '2026-09-12', 'Prime', 50, ${user})`,
          ],
          [
            "coefficient de charges",
            () => sql`INSERT INTO payroll_parameters (organization_id, establishment_id, effective_from, employer_charge_pct, created_by)
              VALUES (${org}, ${est2}, '2026-01-01', 30, ${user})`,
          ],
          [
            "seuil du budget",
            () => sql`INSERT INTO monthly_budgets (organization_id, establishment_id, month, labor_cost_pct)
              VALUES (${org}, ${est2}, '2026-09-01', 33)`,
          ],
          ["ventes", () => vente(org, user, est2, "2026-09-07", 700)],
          [
            "semaine publiée, service prévu",
            () => sql`WITH s AS (INSERT INTO shifts (organization_id, establishment_id, employee_id, team, date, start_time, end_time, created_by)
                VALUES (${org}, ${est2}, ${qui}, 'Salle', '2026-09-22', '10:00', '14:00', ${user}))
              INSERT INTO planning_weeks (organization_id, establishment_id, week_start, published_at) VALUES (${org}, ${est2}, '2026-09-21', now())`,
          ],
          [
            "semaine dépubliée",
            () => sql`UPDATE planning_weeks SET published_at = NULL WHERE establishment_id = ${est2}`,
          ],
          ["taux horaire", () => sql`UPDATE employee_contracts SET hourly_rate_gross = 15 WHERE employee_id = ${qui}`],
          ["équipe de la fiche", () => sql`UPDATE employees SET team = 'Bar' WHERE id = ${qui}`],
          ["société de démonstration", () => sql`UPDATE organizations SET is_demo = true WHERE id = ${org}`],
          ["société réelle", () => sql`UPDATE organizations SET is_demo = false WHERE id = ${org}`],
        ],
        horsMemoire,
      );
      expect(await lecturesDe("shifts", lire)).toBe(0);
      // Sans le droit de voir les ventes ni l'équipe : jamais le résultat gardé d'une personne qui les voit.
      const restreint: typeof A.ctx = { ...A.ctx, role: "manager", permissions: new Set(["finance.view"]) };
      const vu = await getPayrollTracking(restreint, est2, SEPT, "2026-09-20");
      expect([vu.canSales, vu.withDetail, vu.days.length]).toEqual([false, false, 0]);
    } finally {
      vi.useRealTimers();
    }
    for (const t of ["shifts", "sales_entries", "payroll_bonuses", "payroll_parameters", "monthly_budgets"])
      await run(sql`DELETE FROM ${sql.identifier(t)} WHERE establishment_id = ${est2}`);
    await run(sql`DELETE FROM shifts WHERE date = '2026-09-08'`);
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

  it("en-têtes de factures (rapprochement Pennylane) : suivent la facture et le fournisseur", async () => {
    const entetes = (dbx?: DB) => purchaseDocHeaders(A.ctx, [est], YEAR, dbx ?? db);
    await suivre(entetes, [
      [
        "facture ajoutée",
        () => sql`INSERT INTO purchase_invoices (organization_id, establishment_id, supplier_id, invoice_number, invoice_date, total_ht, total_vat, total_ttc, created_by)
          SELECT ${org()}, ${est}, id, 'F-34', '2026-03-03', 100, 5.5, 105.5, ${user()} FROM suppliers WHERE organization_id = ${org()} LIMIT 1`,
      ],
      ["fournisseur renommé", () => sql`UPDATE suppliers SET name = 'Criée' WHERE organization_id = ${org()}`],
      [
        "numéro corrigé",
        () => sql`UPDATE purchase_invoices SET invoice_number = 'F-34 bis' WHERE invoice_number = 'F-34'`,
      ],
      [
        "facture annulée",
        () => sql`UPDATE purchase_invoices SET cancelled_at = now() WHERE invoice_number = 'F-34 bis'`,
      ],
    ]);
    expect(await lecturesDe("purchase_invoices", entetes)).toBe(0);
    await run(sql`DELETE FROM purchase_invoices WHERE invoice_number = 'F-34 bis'`);
  });
});

describe("fiches techniques", () => {
  it("suivent la fiche, ses lignes et ses versions", async () => {
    const org = A.ctx.organizationId,
      user = A.ctx.userId;
    const fiche = sql`(SELECT id FROM recipes WHERE organization_id = ${org} LIMIT 1)`;
    // Tables de correspondance rendues lisibles pour la comparaison.
    const lire = async (dbx?: DB) => {
      const m = await recipeGraphMaps(A.ctx, dbx);
      return [[...m.graph], [...m.versions]];
    };
    await suivre(lire, [
      [
        "fiche ajoutée",
        () =>
          sql`INSERT INTO recipes (organization_id, name, course, portions, created_by) VALUES (${org}, 'Tarte', 'dessert', 4, ${user})`,
      ],
      [
        "ligne ajoutée",
        () => sql`WITH p AS (INSERT INTO purchase_items (organization_id, name, unit, category) VALUES (${org}, 'Farine T35', 'kg', 'food') RETURNING id)
          INSERT INTO recipe_lines (organization_id, recipe_id, position, item_id, quantity, unit) SELECT ${org}, ${fiche}, 1, id, 1, 'kg' FROM p`,
      ],
      ["quantité changée", () => sql`UPDATE recipe_lines SET quantity = 2 WHERE organization_id = ${org}`],
      [
        "version ajoutée",
        () => sql`INSERT INTO recipe_versions (organization_id, recipe_id, version, effective_from, portions, lines, created_by)
          VALUES (${org}, ${fiche}, 1, NULL, 4, '[{"itemId":null,"subRecipeId":null,"quantity":"1","unit":"kg"}]'::jsonb, ${user})`,
      ],
      ["portions changées", () => sql`UPDATE recipes SET portions = 6 WHERE organization_id = ${org}`],
      ["ligne supprimée", () => sql`DELETE FROM recipe_lines WHERE organization_id = ${org}`],
    ]);
    for (const t of ["recipes", "recipe_versions"]) expect(await lecturesDe(t, lire), t).toBe(0);
    const voisin = await recipeGraphMaps(B.ctx);
    expect([voisin.graph.size, voisin.versions.size]).toEqual([0, 0]);
    await run(sql`DELETE FROM purchase_items WHERE name = 'Farine T35'`);
  });
});

describe("allergènes de la carte (C10-148)", () => {
  it("suivent la fiche, ses lignes et chaque produit, et ne sont pas recalculés sinon", async () => {
    const org = A.ctx.organizationId;
    const plat = sql`(SELECT id FROM recipes WHERE organization_id = ${org} AND name = 'Quiche')`,
      lait = sql`organization_id = ${org} AND name = 'Crème fraîche'`;
    const lire = (dbx: DB = db) => allergenDishesUnchecked(org, dbx);
    await suivre(lire, [
      [
        "plat ajouté",
        () =>
          sql`INSERT INTO recipes (organization_id, name, course, portions, selling_price_ttc, created_by) VALUES (${org}, 'Quiche', 'plat', 1, 12, ${A.ctx.userId})`,
      ],
      [
        "produit ajouté à la fiche",
        () => sql`WITH p AS (INSERT INTO purchase_items (organization_id, name, unit, category) VALUES (${org}, 'Crème fraîche', 'kg', 'food') RETURNING id)
          INSERT INTO recipe_lines (organization_id, recipe_id, position, item_id, quantity, unit) SELECT ${org}, ${plat}, 1, id, 1, 'kg' FROM p`,
      ],
      ["allergène déclaré", () => sql`UPDATE purchase_items SET allergens = ARRAY['lait'] WHERE ${lait}`],
      ["trace déclarée", () => sql`UPDATE purchase_items SET allergen_traces = ARRAY['oeufs'] WHERE ${lait}`],
      ["allergène retiré", () => sql`UPDATE purchase_items SET allergens = ARRAY[]::text[] WHERE ${lait}`],
      ["allergène de la fiche", () => sql`UPDATE recipes SET allergens = ARRAY['soja'] WHERE id = ${plat}`],
      ["plat sans prix", () => sql`UPDATE recipes SET selling_price_ttc = NULL WHERE id = ${plat}`],
      ["plat archivé", () => sql`UPDATE recipes SET archived_at = now() WHERE id = ${plat}`],
    ]);
    expect(await lire()).toBe(await lire());
    expect((await allergenDishesUnchecked(B.ctx.organizationId)).dishes).toEqual([]);
    await run(sql`DELETE FROM recipe_lines WHERE organization_id = ${org}`);
    await run(sql`DELETE FROM purchase_items WHERE ${lait}`);
    await run(sql`DELETE FROM recipes WHERE organization_id = ${org} AND name = 'Quiche'`);
  });
});

describe("ventes et derniers prix", () => {
  const org = () => A.ctx.organizationId,
    user = () => A.ctx.userId;

  it("chiffre d'affaires par jour et totaux : suivent chaque vente, sans relire les ventes d'un autre restaurant", async () => {
    const vente = (
      e: string,
      day: string,
      ht: number,
    ) => sql`WITH b AS (INSERT INTO sales_import_batches (organization_id, establishment_id, source, file_name, file_sha256, row_count, total_ht, total_ttc, period_from, period_to, status, imported_by)
        VALUES (${org()}, ${e}, 'csv', 'essai.csv', ${`${e}${day}${ht}`}, 1, ${ht}, ${ht}, ${day}, ${day}, 'completed', ${user()}) RETURNING id)
      INSERT INTO sales_entries (organization_id, establishment_id, batch_id, ticket_ref, business_date, amount_ht, vat_amount, amount_ttc, vat_rate, row_hash, data_status)
      SELECT ${org()}, ${e}, id, 'T1', ${day}, ${ht}, 0, ${ht}, 0, ${`${e}${day}${ht}`}, 'real_unvalidated' FROM b`;
    const lire = async (dbx?: DB) => [
      await dailyActuals(A.ctx, [est], YEAR, dbx),
      (await listSalesTotals(A.ctx, [est], YEAR, dbx)).map((r) => ({ ...r })),
      await soldQuantitiesUnchecked(A.ctx, [est], YEAR.from, YEAR.to, dbx),
      // L'heure du calcul change à chaque affichage, gardé ou non.
      JSON.parse(
        JSON.stringify(await getTicketMetrics(A.ctx, [est], YEAR, dbx), (k, v) => (k === "computedAt" ? null : v)),
      ),
      await dailySales(org(), est, YEAR.from, YEAR.to, dbx),
    ];
    await suivre(lire, [
      ["vente ajoutée", () => vente(est, "2026-04-01", 100)],
      ["vente du même jour", () => vente(est, "2026-04-01", 50)],
      ["vente d'un autre jour", () => vente(est, "2026-04-03", 30)],
    ]);
    await run(vente(est2, "2026-04-02", 10));
    expect(await lecturesDe("sales_entries", lire)).toBe(0);
  });

  it("idées de publication : horaires et plats les plus vendus suivent chaque vente (C10-142)", async () => {
    const maintenant = new Date("2026-03-20T10:00:00Z");
    await run(
      sql`INSERT INTO recipes (organization_id, name, course, portions, created_by, created_at) VALUES (${org()}, 'Cassoulet', 'plat', 4, ${user()}, '2026-01-01')`,
    );
    const plat = (e: string, day: string, ticket: string) =>
      sql`WITH b AS (INSERT INTO sales_import_batches (organization_id, establishment_id, source, file_name, file_sha256, row_count, total_ht, total_ttc, period_from, period_to, status, imported_by)
          VALUES (${org()}, ${e}, 'csv', 'idees.csv', ${`idees${ticket}`}, 1, 20, 20, ${day}, ${day}, 'completed', ${user()}) RETURNING id)
        INSERT INTO sales_entries (organization_id, establishment_id, batch_id, ticket_ref, business_date, amount_ht, vat_amount, amount_ttc, vat_rate, row_hash, data_status, sold_time, product, quantity)
        SELECT ${org()}, ${e}, id, ${ticket}, ${day}, 20, 0, 20, 0, ${`idees${ticket}`}, 'real_unvalidated', '19:30', 'Cassoulet', 1 FROM b`;
    const lire = async (dbx: DB = db) => [
      await ticketsByHourUnchecked(org(), est, "2026-03-20", dbx),
      await bestSellersUnchecked(org(), est, "2026-03-20", dbx),
    ];
    await suivre(lire, [
      ["premier plat vendu", () => plat(est, "2026-03-12", "I1")],
      ["même jour, autre ticket", () => plat(est, "2026-03-12", "I2")],
      ["bord de la période", () => plat(est, "2026-02-18", "I3")],
    ]);
    expect((await socialInsights(A.ctx, est, maintenant)).ideas.find((i) => i.kind === "plat")?.detail).toContain(
      "3 vendus en 30 jours",
    );
    await run(plat(est2, "2026-03-12", "I4"));
    expect(await lecturesDe("sales_entries", lire)).toBe(0);
  });

  it("indicateurs de ventes : suivent ventes, paiements, familles et horaires de service (tour 110)", async () => {
    const MAI = { from: "2026-05-01", to: "2026-05-31" };
    // Page de tickets : mêmes lignes lues, donc mêmes étapes (tour 115).
    const lire = async (dbx?: DB) => [
      await getSalesMetrics(A.ctx, [est], MAI, dbx),
      await listTickets(A.ctx, [est], MAI, { sort: "amount_desc" }, dbx),
    ];
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-06-02T10:00:00Z") });
    try {
      await suivre(
        lire,
        [
          ["vente", () => vente(org(), user(), est, "2026-05-04", 120)],
          ["vente du même jour", () => vente(org(), user(), est, "2026-05-04", 40)],
          [
            "paiement",
            () => sql`INSERT INTO sales_payments (organization_id, establishment_id, batch_id, business_date, ticket_ref, method, amount_ttc, row_hash)
              SELECT organization_id, establishment_id, batch_id, business_date, ticket_ref, 'Carte', 120, 'pmai' FROM sales_entries WHERE amount_ht = 120 AND business_date = '2026-05-04'`,
          ],
          [
            "second paiement",
            () => sql`INSERT INTO sales_payments (organization_id, establishment_id, batch_id, business_date, ticket_ref, method, amount_ttc, row_hash)
              SELECT organization_id, establishment_id, batch_id, business_date, ticket_ref, 'Espèces', 40, 'pmai2' FROM sales_entries WHERE amount_ht = 40 AND business_date = '2026-05-04'`,
          ],
          [
            "famille",
            () => sql`WITH f AS (INSERT INTO sales_families (organization_id, name, created_by) VALUES (${org()}, 'Cuisine', ${user()}) RETURNING id)
              INSERT INTO sales_family_rules (organization_id, family_id, match_kind, match_key, match_label, created_by)
              SELECT ${org()}, id, 'category', 'plats', 'Plats', ${user()} FROM f`,
          ],
          ["famille renommée", () => sql`UPDATE sales_families SET name = 'Chaud' WHERE name = 'Cuisine'`],
          [
            "horaire de service",
            () => sql`INSERT INTO sales_service_periods (organization_id, establishment_id, name, start_time, end_time, created_by)
              VALUES (${org()}, ${est}, 'Midi', '11:00', '15:00', ${user()})`,
          ],
          ["vente retirée", () => sql`DELETE FROM sales_entries WHERE amount_ht = 40 AND business_date = '2026-05-04'`],
        ],
        horsMemoire,
      );
      expect(await lecturesDe("sales_entries", lire)).toBe(0);
      expect(await lecturesDe("sales_payments", lire)).toBe(0);
      // Une recherche, un tri ou une personne sans accès à l'équipe : jamais la page gardée d'une autre demande.
      expect((await listTickets(A.ctx, [est], MAI, { search: "introuvable" })).total).toBe(0);
      expect((await listTickets(A.ctx, [est], MAI)).rows[0]!.servers).toEqual(["Marc"]);
      const caisse: typeof A.ctx = { ...A.ctx, role: "manager", permissions: new Set(["sales.view"]) };
      expect((await listTickets(caisse, [est], MAI)).rows[0]!.servers).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("une vente du jour ne fait relire que le mois en cours (C10-123)", async () => {
    const today = jourParis(),
      PERIODE = { from: addDays(today, -120), to: today };
    const vente = (day: string, ht: number) =>
      sql`WITH b AS (INSERT INTO sales_import_batches (organization_id, establishment_id, source, file_name, file_sha256, row_count, total_ht, total_ttc, period_from, period_to, status, imported_by)
        VALUES (${org()}, ${est2}, 'csv', 'mois.csv', ${`mois${day}${ht}`}, 1, ${ht}, ${ht}, ${day}, ${day}, 'completed', ${user()}) RETURNING id)
      INSERT INTO sales_entries (organization_id, establishment_id, batch_id, ticket_ref, business_date, amount_ht, vat_amount, amount_ttc, vat_rate, row_hash, data_status)
      SELECT ${org()}, ${est2}, id, 'T1', ${day}, ${ht}, 0, ${ht}, 0, ${`mois${day}${ht}`}, 'real_unvalidated' FROM b`;
    const lire = async (dbx?: DB) =>
      (await listSalesTotals(A.ctx, [est2], PERIODE, dbx))
        .map((r) => ({ ...r }))
        .sort((a, b) => a.businessDate.localeCompare(b.businessDate) || a.id.localeCompare(b.id));
    await run(vente(addDays(today, -100), 80));
    await run(vente(today, 10));
    expect(await lire()).toEqual(await neuf(lire));
    await run(vente(today, 20));
    let lues: unknown;
    expect(await lecturesDe("sales_entries", async () => (lues = await lire()))).toBe(1);
    expect(lues).toEqual(await neuf(lire));
    // Une vente ancienne est vue aussi : c'est l'autre morceau qui est relu.
    await run(vente(addDays(today, -90), 30));
    expect(await lecturesDe("sales_entries", async () => (lues = await lire()))).toBe(1);
    expect(lues).toEqual(await neuf(lire));
    expect(morceaux(PERIODE)).toHaveLength(2);
  });

  it("morceaux d'une période : bout à bout, sans jour perdu ni compté deux fois", () => {
    const an = { from: "2026-01-01", to: "2026-12-31" };
    const coupe = (p: typeof an, today: string) => morceaux(p, debutDuCourant(today));
    expect(coupe(an, "2026-12-27")).toEqual([
      { from: "2026-01-01", to: "2026-11-30" },
      { from: "2026-12-01", to: "2026-12-31" },
    ]);
    // Première semaine du mois : le mois d'avant bouge encore.
    expect(coupe(an, "2026-03-03")[0]).toEqual({ from: "2026-01-01", to: "2026-01-31" });
    // Période finie, ou tout entière dans le mois : un seul morceau.
    expect(coupe(an, "2027-04-20")).toEqual([an]);
    const mois = { from: "2026-12-01", to: "2026-12-27" };
    expect(coupe(mois, "2026-12-27")).toEqual([mois]);
  });

  it("derniers prix : suivent factures et réceptions", async () => {
    await run(
      sql`INSERT INTO purchase_items (organization_id, name, category, unit) VALUES (${org()}, 'Tomate', 'food', 'kg')`,
    );
    const item = sql`(SELECT id FROM purchase_items WHERE organization_id = ${org()} LIMIT 1)`,
      sup = sql`(SELECT id FROM suppliers WHERE organization_id = ${org()} LIMIT 1)`;
    const lire = async (dbx?: DB) => [...(await lastPricesUnchecked(A.ctx, [est], null, undefined, dbx))];
    await suivre(lire, [
      [
        "facture",
        () => sql`WITH i AS (INSERT INTO purchase_invoices (organization_id, establishment_id, supplier_id, invoice_number, invoice_date, total_ht, total_vat, total_ttc, created_by)
          VALUES (${org()}, ${est}, ${sup}, 'F-2', '2026-05-01', 100, 5.5, 105.5, ${user()}) RETURNING id)
          INSERT INTO purchase_invoice_lines (organization_id, invoice_id, position, label, category, quantity, unit, unit_price_ht, vat_rate, line_ht, item_id)
          SELECT ${org()}, id, 1, 'Tomates', 'food', 10, 'kg', 10, 5.5, 100, ${item} FROM i`,
      ],
      [
        "ligne plus récente",
        () => sql`INSERT INTO purchase_invoice_lines (organization_id, invoice_id, position, label, category, quantity, unit, unit_price_ht, vat_rate, line_ht, item_id, created_at)
          SELECT ${org()}, id, 2, 'Tomates', 'food', 10, 'kg', 9, 5.5, 90, ${item}, now() + interval '1 minute' FROM purchase_invoices WHERE invoice_number = 'F-2'`,
      ],
      ["fournisseur renommé", () => sql`UPDATE suppliers SET name = 'Halles' WHERE organization_id = ${org()}`],
    ]);
    expect(await lecturesDe("purchase_invoice_lines", lire)).toBe(0);
  });

  it("livraisons sans facture : suivent la réception, le fournisseur et la facture liée", async () => {
    const sup = sql`(SELECT id FROM suppliers WHERE organization_id = ${org()} LIMIT 1)`,
      cmd = sql`(SELECT id FROM purchase_orders WHERE organization_id = ${org()} LIMIT 1)`;
    await run(sql`WITH o AS (INSERT INTO purchase_orders (organization_id, establishment_id, supplier_id, number, expected_date, created_by)
          VALUES (${org()}, ${est}, ${sup}, 'BC-T29', '2026-06-02', ${user()}) RETURNING id)
          INSERT INTO purchase_order_lines (organization_id, order_id, item_id, position, quantity, unit_price_ht, line_ht)
          SELECT ${org()}, id, (SELECT id FROM purchase_items WHERE organization_id = ${org()} LIMIT 1), 1, 10, 2, 20 FROM o`);
    await run(sql`UPDATE purchase_order_lines SET received_quantity = 10 WHERE order_id = ${cmd}`);
    const lire = (dbx?: DB) => deliveriesWithoutInvoiceUnchecked(A.ctx, [est], YEAR, dbx ?? db);
    await suivre(lire, [
      [
        "commande reçue",
        () => sql`UPDATE purchase_orders SET status = 'received', received_date = '2026-06-02' WHERE id = ${cmd}`,
      ],
      ["fournisseur renommé", () => sql`UPDATE suppliers SET name = 'Rungis' WHERE organization_id = ${org()}`],
      [
        "facture liée",
        () => sql`INSERT INTO purchase_invoices (organization_id, establishment_id, supplier_id, purchase_order_id, invoice_number, invoice_date, total_ht, total_vat, total_ttc, created_by)
          VALUES (${org()}, ${est}, ${sup}, ${cmd}, 'F-3', '2026-06-03', 16, 0.88, 16.88, ${user()})`,
      ],
    ]);
    expect(await lecturesDe("purchase_order_lines", lire)).toBe(0);
  });

  it("contrôle des commandes : suit chaque table du rapprochement (C10-130)", async () => {
    const dans = (table: string, nom: string) =>
      sql`(SELECT id FROM ${sql.raw(table)} WHERE organization_id = ${org()} AND name = ${nom})`;
    const sup = dans("suppliers", "Marée Exemple"),
      item = dans("purchase_items", "Saumon frais"),
      cmd = sql`(SELECT id FROM purchase_orders WHERE organization_id = ${org()} AND number = 'BC-130')`;
    await run(
      sql`INSERT INTO suppliers (organization_id, name, created_by) VALUES (${org()}, 'Marée Exemple', ${user()})`,
    );
    await run(
      sql`INSERT INTO purchase_items (organization_id, name, category, unit) VALUES (${org()}, 'Saumon frais', 'food', 'kg')`,
    );
    const facture = (label: string, prix: string, ht: string) =>
      JSON.stringify([
        { label, reference: null, quantity: "10", unit: "kg", unitPriceHt: prix, lineHt: ht, vatRate: "5.5" },
      ]);
    const PERIODE = { from: "2026-08-01", to: "2026-08-31" };
    const lire = (dbx?: DB) => orderControlBoard(A.ctx, [est, est2], PERIODE, {}, dbx);
    await suivre(
      lire,
      [
        [
          "commande envoyée",
          () => sql`WITH o AS (INSERT INTO purchase_orders (organization_id, establishment_id, supplier_id, number, expected_date, status, created_by)
            VALUES (${org()}, ${est}, ${sup}, 'BC-130', '2026-08-30', 'sent', ${user()}) RETURNING id)
            INSERT INTO purchase_order_lines (organization_id, order_id, item_id, position, quantity, unit_price_ht, line_ht)
            SELECT ${org()}, id, ${item}, 1, 10, 2, 20 FROM o`,
        ],
        [
          "quantité commandée",
          () =>
            sql`UPDATE purchase_order_lines SET quantity = 10.5, received_quantity = 10, received_unit_price_ht = 2 WHERE order_id = ${cmd}`,
        ],
        [
          "Pennylane relié",
          () => sql`INSERT INTO integration_connections (organization_id, establishment_id, provider)
            VALUES (${org()}, ${est}, 'pennylane')`,
        ],
        // Une facture arrive jusqu'à 45 jours après la livraison, donc après la fin de la période.
        [
          "facture Pennylane",
          () => sql`INSERT INTO pennylane_records (organization_id, establishment_id, kind, external_id, number, third_party, date, amount, lines)
            VALUES (${org()}, ${est}, 'supplier_invoice', 'f-130', 'M-130', 'Marée Exemple', '2026-10-10', 22.16, ${facture("Saumon frais", "2.1", "21")}::jsonb)`,
        ],
        [
          "commande reçue",
          () => sql`UPDATE purchase_orders SET status = 'received', received_date = '2026-08-30' WHERE id = ${cmd}`,
        ],
        [
          "tolérance de prix",
          () =>
            sql`INSERT INTO purchase_control_settings (organization_id, price_tolerance_pct, updated_by) VALUES (${org()}, 10, ${user()})`,
        ],
        [
          "facture relue",
          () =>
            sql`UPDATE pennylane_records SET lines = ${facture("Filet ZX 40", "2.5", "25")}::jsonb WHERE external_id = 'f-130'`,
        ],
        [
          "libellé du catalogue du fournisseur",
          () => sql`INSERT INTO supplier_offers (organization_id, item_id, supplier_id, price_ht, content_quantity, content_unit, label, created_by)
            VALUES (${org()}, ${item}, ${sup}, 2, 1, 'kg', 'Filet ZX 40', ${user()})`,
        ],
        ["offre retirée", () => sql`DELETE FROM supplier_offers WHERE label = 'Filet ZX 40'`],
        ["article renommé", () => sql`UPDATE purchase_items SET name = 'Filet ZX 40' WHERE id = ${item}`],
        [
          "avoir demandé",
          () => sql`INSERT INTO credit_requests (organization_id, establishment_id, supplier_id, purchase_order_id, number, request_date, total_ht, created_by)
            VALUES (${org()}, ${est}, ${sup}, ${cmd}, 'AV-130', '2026-10-11', 5, ${user()})`,
        ],
        [
          "bon de livraison photographié",
          () => sql`INSERT INTO delivery_note_scans (organization_id, establishment_id, order_id, content, mime, size, status, created_by)
            VALUES (${org()}, ${est}, ${cmd}, '\\x00', 'image/jpeg', 1, 'echec', ${user()})`,
        ],
        ["restaurant renommé", () => sql`UPDATE establishments SET name = 'Gardées 130' WHERE id = ${est}`],
        ["facture supprimée", () => sql`DELETE FROM pennylane_records WHERE external_id = 'f-130'`],
        ["fournisseur renommé", () => sql`UPDATE suppliers SET name = 'Marée 130' WHERE id = ${sup}`],
      ],
      horsMemoire,
    );
    for (const table of ["purchase_order_lines", "pennylane_records", "supplier_offers"])
      expect(await lecturesDe(table, lire)).toBe(0);
    // Un autre périmètre ou un autre fournisseur ne reçoit jamais le tableau gardé pour le premier.
    expect((await orderControlBoard(A.ctx, [est2], PERIODE)).rows).toEqual([]);
    expect((await orderControlBoard(A.ctx, [est], PERIODE, { supplierId: est })).rows).toEqual([]);
    expect((await orderControlBoard(B.ctx, [estB], PERIODE)).rows).toEqual([]);
  });

  it("notes des fournisseurs : suivent commandes, réceptions, factures, avoirs et réglages (C10-132)", async () => {
    const JOUR = "2026-08-31";
    await run(
      sql`INSERT INTO suppliers (organization_id, name, created_by) VALUES (${org()}, 'Note Exemple', ${user()})`,
    );
    await run(
      sql`INSERT INTO purchase_items (organization_id, name, category, unit) VALUES (${org()}, 'Citron noté', 'food', 'kg')`,
    );
    const sup = sql`(SELECT id FROM suppliers WHERE organization_id = ${org()} AND name LIKE 'Note%')`,
      item = sql`(SELECT id FROM purchase_items WHERE organization_id = ${org()} AND name = 'Citron noté')`,
      cmd = sql`(SELECT id FROM purchase_orders WHERE organization_id = ${org()} AND number = 'BC-132')`;
    const facture = (numero: string, jour: string, prix: string) =>
      sql`WITH i AS (INSERT INTO purchase_invoices (organization_id, establishment_id, supplier_id, invoice_number, invoice_date, total_ht, total_vat, total_ttc, created_by)
        VALUES (${org()}, ${est}, ${sup}, ${numero}, ${jour}, 10, 0.55, 10.55, ${user()}) RETURNING id)
        INSERT INTO purchase_invoice_lines (organization_id, invoice_id, position, label, category, quantity, unit, unit_price_ht, vat_rate, line_ht, item_id)
        SELECT ${org()}, id, 1, 'Citron', 'food', 1, 'kg', ${prix}, 5.5, 10, ${item} FROM i`;
    const lire = async (dbx?: DB) => [...(await supplierRatings(A.ctx, [est], JOUR, {}, dbx))];
    // Une seule facture ne dit rien du prix : il en faut deux pour voir une hausse.
    await run(facture("N-1", "2026-08-01", "10"));
    const recue = sql`UPDATE purchase_order_lines SET quantity = 10, received_quantity = 5 WHERE order_id = ${cmd}`;
    await suivre(
      lire,
      [
        [
          "commande en retard",
          () => sql`WITH o AS (INSERT INTO purchase_orders (organization_id, establishment_id, supplier_id, number, expected_date, status, created_by)
            VALUES (${org()}, ${est}, ${sup}, 'BC-132', '2026-08-20', 'sent', ${user()}) RETURNING id)
            INSERT INTO purchase_order_lines (organization_id, order_id, item_id, position, quantity, unit_price_ht, line_ht)
            SELECT ${org()}, id, ${item}, 1, 10, 2, 20 FROM o`,
        ],
        [
          "commande reçue",
          () => sql`WITH l AS (${recue} RETURNING order_id)
            UPDATE purchase_orders SET status = 'received', received_date = '2026-08-20' WHERE id IN (SELECT order_id FROM l)`,
        ],
        ["facture plus chère", () => facture("N-2", "2026-08-15", "15")],
        [
          "réglages",
          () =>
            sql`UPDATE purchase_control_settings SET rise_threshold_pct = 90, reception_tolerance_pct = 50 WHERE organization_id = ${org()}`,
        ],
        [
          "avoir demandé",
          () => sql`INSERT INTO credit_requests (organization_id, establishment_id, supplier_id, number, request_date, total_ht, created_by)
            VALUES (${org()}, ${est}, ${sup}, 'AV-132', '2026-08-21', 5, ${user()})`,
        ],
        ["fournisseur renommé", () => sql`UPDATE suppliers SET name = 'Note 132' WHERE id = ${sup}`],
      ],
      horsMemoire,
    );
    for (const table of ["purchase_order_lines", "purchase_invoice_lines"])
      expect(await lecturesDe(table, lire)).toBe(0);
    // Un seul fournisseur demandé, un autre restaurant ou un autre jour : jamais la note gardée pour la page entière.
    expect((await supplierRatings(A.ctx, [est], JOUR, { supplierIds: [] })).size).toBe(0);
    expect(JSON.stringify([...(await supplierRatings(A.ctx, [est2], JOUR))])).not.toBe(JSON.stringify(await lire()));
    expect([...(await supplierRatings(A.ctx, [est], "2027-12-31")).values()][0]!.period.to).toBe("2027-12-31");
  });

  it("quantités achetées et premier achat : suivent factures et réceptions", async () => {
    const item = sql`(SELECT id FROM purchase_items WHERE organization_id = ${org()} LIMIT 1)`,
      sup = sql`(SELECT id FROM suppliers WHERE organization_id = ${org()} LIMIT 1)`,
      cmd = sql`(SELECT id FROM purchase_orders WHERE organization_id = ${org()} AND number = 'BC-T32')`;
    await run(sql`WITH o AS (INSERT INTO purchase_orders (organization_id, establishment_id, supplier_id, number, expected_date, created_by)
          VALUES (${org()}, ${est}, ${sup}, 'BC-T32', '2026-02-01', ${user()}) RETURNING id)
          INSERT INTO purchase_order_lines (organization_id, order_id, item_id, position, quantity, unit_price_ht, line_ht)
          SELECT ${org()}, id, ${item}, 1, 4, 2, 8 FROM o`);
    await run(sql`UPDATE purchase_order_lines SET received_quantity = 4 WHERE order_id = ${cmd}`);
    const lire = async (dbx?: DB) => {
      const q = await purchasedQuantitiesUnchecked(A.ctx, [est], "2026-01-01", "2026-12-31", dbx);
      return [[...q.quantity].map(([id, v]) => [id, v.toString()]), [...q.first]];
    };
    await suivre(lire, [
      [
        "commande reçue, premier achat avancé",
        () => sql`UPDATE purchase_orders SET status = 'received', received_date = '2026-02-01' WHERE id = ${cmd}`,
      ],
      [
        "ligne de facture ajoutée",
        () => sql`INSERT INTO purchase_invoice_lines (organization_id, invoice_id, position, label, category, quantity, unit, unit_price_ht, vat_rate, line_ht, item_id)
          SELECT ${org()}, id, 9, 'Tomates', 'food', 5, 'kg', 10, 5.5, 50, ${item} FROM purchase_invoices WHERE organization_id = ${org()} AND invoice_number = 'F-2'`,
      ],
    ]);
    expect(await lecturesDe("purchase_invoice_lines", lire)).toBe(0);
    expect(await lecturesDe("purchase_order_lines", lire)).toBe(0);
  });
});

describe("empreintes demandées au même instant (C10-062)", () => {
  const de = (org: string): Parameters<typeof empreinteDe>[1] => [{ suivie: "suppliers", org }];
  const seule = (org: string, dbx: DB) => empreinteDe(dbx, de(org));

  it("une seule requête, chacune reçoit la sienne", async () => {
    const orgs = [A.ctx.organizationId, B.ctx.organizationId];
    const attendu = [await horsMemoire((d) => seule(orgs[0]!, d)), await horsMemoire((d) => seule(orgs[1]!, d))];
    let recu: string[] = [];
    const n = await lecturesDe("change_marks", async () => {
      recu = await Promise.all([...orgs, ...orgs].map((o) => empreinteDe(db, de(o))));
    });
    expect(n).toBe(1);
    expect(recu).toEqual([...attendu, ...attendu]);
  });

  it("jamais deux organisations liées dans la même requête", async () => {
    const [a, b] = [A.ctx.organizationId, B.ctx.organizationId];
    const n = await lecturesDe("change_marks", async () => {
      const [chezA, voisin, chezB] = await Promise.all([
        withTenant(a, () => empreinteDe(db, de(a))),
        // Lié à A, il demande B : l'isolation de la base ne lui montre rien.
        withTenant(a, () => empreinteDe(db, de(b))),
        withTenant(b, () => empreinteDe(db, de(b))),
      ]);
      expect(voisin).toBe("0:0");
      expect([chezA, chezB]).toEqual([await horsMemoire((d) => seule(a, d)), await horsMemoire((d) => seule(b, d))]);
    });
    // Deux requêtes groupées, puis les deux de contrôle.
    expect(n).toBe(4);
  });

  it("une requête refusée fait échouer ses demandes sans les laisser en attente, et la suivante repart", async () => {
    const r = await Promise.allSettled([A.ctx.organizationId, "invalide"].map((o) => empreinteDe(db, de(o))));
    expect(r.map((x) => x.status)).toEqual(["rejected", "rejected"]);
    expect(await empreinteDe(db, de(A.ctx.organizationId))).toMatch(/^\d+:\d+$/);
  });
});

describe("articles suivis de la page Prix d'achat", () => {
  const org = () => A.ctx.organizationId,
    user = () => A.ctx.userId;

  it("prix suivis : suivent livraison, facture, fournisseur, produit et prix Pennylane (tour 111)", async () => {
    const lire = (dbx?: DB) => listTrackedItems(A.ctx, dbx);
    await run(
      sql`INSERT INTO purchase_items (organization_id, name, category, unit) VALUES (${org()}, 'Poireau suivi', 'food', 'kg')`,
    );
    const item = sql`(SELECT id FROM purchase_items WHERE name = 'Poireau suivi')`,
      sup = sql`(SELECT id FROM suppliers WHERE organization_id = ${org()} LIMIT 1)`;
    await run(sql`WITH o AS (INSERT INTO purchase_orders (organization_id, establishment_id, supplier_id, number, expected_date, created_by)
        VALUES (${org()}, ${est}, ${sup}, 'BC-T111', '2026-03-02', ${user()}) RETURNING id)
      INSERT INTO purchase_order_lines (organization_id, order_id, item_id, position, quantity, unit_price_ht, line_ht)
      SELECT ${org()}, id, ${item}, 1, 10, 2, 20 FROM o`);
    await run(
      sql`UPDATE purchase_order_lines SET received_quantity = 10, received_unit_price_ht = 2 WHERE item_id = ${item}`,
    );
    await suivre(lire, [
      [
        "livraison reçue",
        () =>
          sql`UPDATE purchase_orders SET status = 'received', received_date = '2026-03-02' WHERE number = 'BC-T111'`,
      ],
      [
        "facture plus récente",
        () => sql`WITH i AS (INSERT INTO purchase_invoices (organization_id, establishment_id, supplier_id, invoice_number, invoice_date, total_ht, total_vat, total_ttc, created_by)
          VALUES (${org()}, ${est}, ${sup}, 'F-111', '2026-04-03', 30, 1.65, 31.65, ${user()}) RETURNING id)
          INSERT INTO purchase_invoice_lines (organization_id, invoice_id, item_id, position, label, category, quantity, unit, unit_price_ht, vat_rate, line_ht)
          SELECT ${org()}, id, ${item}, 1, 'Poireau', 'food', 10, 'kg', 3, 5.5, 30 FROM i`,
      ],
      [
        "prix Pennylane",
        () => sql`WITH r AS (INSERT INTO pennylane_records (organization_id, establishment_id, kind, external_id, number, third_party, date, amount)
            VALUES (${org()}, ${est}, 'supplier_invoice', 'f-111', 'M-111', 'Primeur Exemple', '2026-05-10', 40) RETURNING id)
          INSERT INTO pennylane_item_prices (organization_id, establishment_id, record_id, line_index, item_id, invoice_date, supplier_name, label, quantity, unit_price_ht, method)
          SELECT ${org()}, ${est}, id, 0, ${item}, '2026-05-10', 'Primeur Exemple', 'Poireau', 10, 4, 'libelle' FROM r`,
      ],
      ["prix Pennylane retiré", () => sql`DELETE FROM pennylane_records WHERE external_id = 'f-111'`],
      [
        "fournisseur renommé",
        () =>
          sql`UPDATE suppliers SET name = 'Halle' WHERE id = (SELECT supplier_id FROM purchase_invoices WHERE invoice_number = 'F-111')`,
      ],
      ["facture annulée", () => sql`UPDATE purchase_invoices SET cancelled_at = now() WHERE invoice_number = 'F-111'`],
      ["produit renommé", () => sql`UPDATE purchase_items SET name = 'Poireau suivi bis' WHERE id = ${item}`],
      ["produit archivé", () => sql`UPDATE purchase_items SET archived_at = now() WHERE name = 'Poireau suivi bis'`],
    ]);
    expect(await lire()).toBe(await lire());
    // Une personne limitée à l'autre restaurant n'a jamais la liste gardée de toute l'organisation.
    await run(sql`UPDATE purchase_items SET archived_at = NULL WHERE name = 'Poireau suivi bis'`);
    expect((await lire()).map((x) => x.name)).toContain("Poireau suivi bis");
    const limite = { ...A.ctx, role: "manager" as const, establishmentIds: [est2] };
    expect(await listTrackedItems(limite)).toEqual([]);
  });
});

describe("témoins de modification", () => {
  const marques = async () =>
    (await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM change_marks`)).rows[0]!.n;

  it("chaque table suivie a ses trois déclencheurs", async () => {
    const r = await db.execute<{ t: string }>(
      sql`SELECT tgrelid::regclass::text AS t FROM pg_trigger WHERE tgfoid = 'altair_mark_change'::regproc AND tgenabled <> 'D'`,
    );
    for (const t of Object.keys(TABLES_SUIVIES))
      expect(
        r.rows.filter((x) => x.t === t),
        t,
      ).toHaveLength(3);
  });

  it("une écriture annulée ne laisse pas de témoin, une écriture sans ligne touchée non plus", async () => {
    const avant = await marques();
    await db
      .transaction(async (tx) => {
        await tx.execute(sql`UPDATE shifts SET end_time = '20:00'`);
        throw new Error("annulé");
      })
      .catch(() => null);
    await run(sql`UPDATE shifts SET end_time = '20:00' WHERE date = '1999-01-01'`);
    expect(await marques()).toBe(avant);
  });

  it("un service passé d'un salarié à l'autre marque les deux", async () => {
    const lire = () => empreintesPar(db, A.ctx.organizationId, ["shifts"], [lea, max]);
    const avant = await lire();
    await run(
      sql`UPDATE shifts SET employee_id = ${max} WHERE id = (SELECT id FROM shifts WHERE employee_id = ${lea} LIMIT 1)`,
    );
    const apres = await lire();
    expect(apres.get(lea)).not.toBe(avant.get(lea));
    expect(apres.get(max)).not.toBe(avant.get(max));
  });

  it("posé aussi sous le rôle isolé d'une organisation, et invisible aux autres", async () => {
    const avant = await marques();
    await withTenant(A.ctx.organizationId, () => db.execute(sql`UPDATE shifts SET end_time = '21:00'`));
    expect(await marques()).toBeGreaterThan(avant);
    const vus = await withTenant(B.ctx.organizationId, () =>
      db.execute<{ o: string }>(sql`SELECT DISTINCT organization_id AS o FROM change_marks`),
    );
    expect(vus.rows.every((r) => r.o === B.ctx.organizationId)).toBe(true);
  });

  it("le jour touché : un pointage d'aujourd'hui ne fait pas relire un mois passé, un shift déplacé si", async () => {
    const mars = { from: "2026-03-01", to: "2026-03-31" };
    const unMois = () => payrollCostInputs(A.ctx, [est], mars);
    const ajout = (date: string) =>
      sql`INSERT INTO shifts (organization_id, establishment_id, employee_id, team, date, start_time, end_time, created_by)
        VALUES (${A.ctx.organizationId}, ${est}, ${lea}, 'Cuisine', ${date}, '10:00', '15:00', ${A.ctx.userId})`;
    await unMois();
    await run(ajout("2026-08-12"));
    expect(await lecturesDe("shifts", unMois)).toBe(0);
    const avant = JSON.stringify(await unMois());
    await run(sql`UPDATE shifts SET date = '2026-03-12' WHERE date = '2026-08-12' AND employee_id = ${lea}`);
    expect(JSON.stringify(await unMois())).not.toBe(avant);
    await run(sql`UPDATE shifts SET date = '2026-08-12' WHERE date = '2026-03-12' AND employee_id = ${lea}`);
    expect(JSON.stringify(await unMois())).toBe(avant);
    // Semaine à cheval sur deux mois : le 30 mars compte dans la même semaine que le 2 avril.
    await run(ajout("2026-04-02"));
    expect(await lecturesDe("shifts", unMois)).toBeGreaterThan(0);
  });

  it("une commande non reçue ne compte que pour les lectures de toutes les commandes", async () => {
    const org = A.ctx.organizationId;
    const lire = (recues: boolean) => empreinteDe(db, [{ suivie: "purchase_orders", org, recues }]);
    const [toutes, recues] = [await lire(false), await lire(true)];
    await run(
      sql`INSERT INTO purchase_orders (organization_id, establishment_id, supplier_id, number, expected_date, created_by)
        VALUES (${org}, ${est}, (SELECT id FROM suppliers WHERE organization_id = ${org} LIMIT 1), 'BC-T29-B', '2026-07-01', ${A.ctx.userId})`,
    );
    expect(await lire(false)).not.toBe(toutes);
    expect(await lire(true)).toBe(recues);
    await run(
      sql`UPDATE purchase_orders SET status = 'received', received_date = '2026-07-01' WHERE number = 'BC-T29-B'`,
    );
    expect(await lire(true)).not.toBe(recues);
  });

  it("témoins de plus de deux jours effacés, et aucune lecture gardée plus d'un jour", async () => {
    expect(await purgeOldMarks()).toBe(0);
    expect(await purgeOldMarks(new Date(Date.now() + 3 * 86_400_000))).toBeGreaterThan(0);
    expect(await marques()).toBe(0);
    const lire = () => payrollCostInputs(A.ctx, [est], YEAR);
    await lire();
    expect(await lecturesDe("shifts", lire)).toBe(0);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 86_400_000 });
    try {
      expect(await lecturesDe("shifts", lire)).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
