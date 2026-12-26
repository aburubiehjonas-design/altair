import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  applyBudgetFromHistory,
  budgetFromHistory,
  budgetYear,
  knownBase,
  saveBudget,
} from "@/lib/services/finance/budget";
import { createExpense } from "@/lib/services/finance/expenses";
import { importSalesFile } from "@/lib/services/finance/sales";
import { addDays } from "@/lib/reservations/rules";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let co: { id: string };
const TODAY = "2026-12-26";
/** 1 000 € HT et 40 couverts par jour, du premier au dernier jour compris. */
async function restaurant(name: string, from: string, to: string) {
  const e = (await createEstablishment(A.ctx, { companyId: co.id, name })).id;
  const rows = ["date;reference;categorie;montant_ttc;taux_tva;couverts"];
  for (let d = from; d <= to; d = addDays(d, 1)) rows.push(`${d};${d};Cuisine;1100,00;10;40`);
  const file = { establishmentId: e, fileName: "v.csv", today: TODAY, content: rows.join("\n") };
  expect((await importSalesFile(A.ctx, file)).ok).toBe(true);
  return e;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("tour84");
  co = await createCompany(A.ctx, { legalName: "Base SAS" });
});
afterAll(() => pool.end());

describe("objectifs calculés depuis un mois pas terminé (C19-256)", () => {
  it("décembre au 26 : la base s'arrête au 25 et vaut un mois entier de janvier", async () => {
    const e = await restaurant("En cours", "2026-10-01", "2026-12-25");
    await createExpense(A.ctx, {
      establishmentId: e,
      category: "rent",
      label: "Loyer",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
      amountHt: "3100",
      vatRate: "20",
      dataStatus: "real_unvalidated",
    });
    const p = await budgetFromHistory(A.ctx, e, "2027-01", "previous_month", "0", TODAY);
    expect(p).toMatchObject({
      basePeriod: { from: "2026-12-01", to: "2026-12-25" },
      basePartial: true,
      baseSalesUntil: null,
    });
    // 25 000 € sur 25 jours : 31 000 € sur 31, et non 25 000 €. Loyer : 3 100 € entiers.
    expect(p.targets).toMatchObject({ revenueHt: "31000.00", covers: 1240, chargesHt: "3100.00" });
    // L'année suivante, décembre se prépare sur la même base.
    const r = await applyBudgetFromHistory(A.ctx, {
      establishmentId: e,
      month: "2027-10",
      basis: "last_year",
      growthPct: "10",
      untilDecember: true,
      today: TODAY,
    });
    expect(r).toEqual({ written: 3, skipped: 0 });
    const y = await budgetYear(A.ctx, e, 2027);
    expect(y.slice(9).map((m) => m.budget?.revenueHt)).toEqual(["34100.0000", "33000.0000", "34100.0000"]);
  });

  it("mois de base à peine commencé : refusé avec la marche à suivre, jamais enregistré", async () => {
    const e = await restaurant("Début de mois", "2026-11-01", "2026-12-04");
    await expect(budgetFromHistory(A.ctx, e, "2027-01", "previous_month", "0", "2026-12-05")).rejects.toThrow(
      /pas encore 7 jours terminés/,
    );
    const input = { establishmentId: e, month: "2027-01", basis: "previous_month" as const, growthPct: "0" };
    expect(await applyBudgetFromHistory(A.ctx, { ...input, today: "2026-12-05" })).toEqual({ written: 0, skipped: 1 });
  });

  it("ouverture en cours de mois et ventes en retard", async () => {
    const e = await restaurant("Ouvert le 16", "2026-10-16", "2026-11-20");
    const p = await budgetFromHistory(A.ctx, e, "2027-10", "last_year", "0", TODAY);
    expect(p.basePeriod).toEqual({ from: "2026-10-16", to: "2026-10-31" });
    expect(p.targets.revenueHt).toBe("31000.00");
    const late = await budgetFromHistory(A.ctx, e, "2027-11", "last_year", "0", TODAY);
    expect(late).toMatchObject({
      basePeriod: { from: "2026-11-01", to: "2026-11-20" },
      baseSalesUntil: "2026-11-20",
      targets: { revenueHt: "30000.00" },
    });
  });

  it("factures d'achat manquantes dans la base : ni charges ni coût nourriture absurdes (C19-257)", async () => {
    const e = await restaurant("Sans factures", "2026-08-01", "2026-12-25");
    const food = (month: string, last: string, amountHt: string) =>
      createExpense(A.ctx, {
        establishmentId: e,
        category: "food",
        label: `Achats ${month}`,
        periodStart: `${month}-01`,
        periodEnd: `${month}-${last}`,
        amountHt,
        vatRate: "5.5",
        dataStatus: "real_unvalidated",
      });
    await food("2026-09", "30", "9000");
    await food("2026-10", "31", "9300");
    const read = (month: string) => budgetFromHistory(A.ctx, e, month, "previous_month", "0", TODAY);
    expect(await read("2026-11")).toMatchObject({ basePurchasesGap: null, targets: { foodCostPct: "30.00" } });
    // Novembre : aucun achat lu, contre 30 % des ventes en septembre et octobre (août n'en a pas : 19,9 % sur trois mois).
    const nov = await read("2026-12");
    expect(nov.basePurchasesGap).toMatchObject({ currentPct: "0.0", usualPct: "19.9" });
    expect(nov.targets).toMatchObject({ revenueHt: "31000.00", chargesHt: null, foodCostPct: null });
    await saveBudget(A.ctx, { establishmentId: e, month: "2026-12", foodCostPct: "29", chargesHt: "20000" });
    const input = { establishmentId: e, month: "2026-12", basis: "previous_month" as const, growthPct: "0" };
    expect((await applyBudgetFromHistory(A.ctx, { ...input, today: TODAY })).written).toBe(1);
    expect((await budgetYear(A.ctx, e, 2026))[11]!.budget).toMatchObject({
      revenueHt: "31000.0000",
      foodCostPct: "29.00",
      chargesHt: "20000.0000",
    });
  });

  it("bornes de la base", () => {
    const dec = { from: "2026-12-01", to: "2026-12-31" };
    expect(knownBase(dec, "2027-01-01", "2020-01-01")).toEqual(dec);
    expect(knownBase(dec, "2026-12-08", null)).toEqual({ from: "2026-12-01", to: "2026-12-07" });
    expect(knownBase(dec, "2026-12-07", null)).toBeNull();
    expect(knownBase(dec, "2026-11-20", null)).toBeNull();
    // Première vente dans la première semaine : le mois reste entier.
    expect(knownBase(dec, "2027-02-01", "2026-12-07")).toEqual(dec);
  });
});
