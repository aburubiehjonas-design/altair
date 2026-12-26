import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { applyBudgetFromHistory, budgetFromHistory, budgetYear } from "@/lib/services/finance/budget";
import { importSalesFile } from "@/lib/services/finance/sales";
import { addDays } from "@/lib/reservations/rules";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let co: { id: string };
const TODAY = "2026-12-26";
/** 1 000 € HT par jour ouvert ; `open` dit si le restaurant vend ce jour-là. */
async function restaurant(name: string, to: string, open: (d: string) => boolean = () => true) {
  const e = (await createEstablishment(A.ctx, { companyId: co.id, name })).id;
  const rows = ["date;reference;categorie;montant_ttc;taux_tva;couverts"];
  for (let d = "2026-10-01"; d <= to; d = addDays(d, 1)) if (open(d)) rows.push(`${d};${d};Cuisine;1100,00;10;40`);
  const file = { establishmentId: e, fileName: "v.csv", today: TODAY, content: rows.join("\n") };
  expect((await importSalesFile(A.ctx, file)).ok).toBe(true);
  return e;
}
const january = (e: string) => budgetFromHistory(A.ctx, e, "2027-01", "previous_month", "0", TODAY);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("tour87");
  co = await createCompany(A.ctx, { legalName: "Base SAS" });
});
afterAll(() => pool.end());

describe("base du budget : ventes pas toutes reçues", () => {
  it("un seul jour d'ouverture manquant suffit : la base s'arrête à la dernière vente (C19-263)", async () => {
    // Ventes jusqu'au 23, le 24 manque, le 25 est férié.
    const e = await restaurant("Jusqu'au 23", "2026-12-23");
    const p = await january(e);
    expect(p).toMatchObject({
      basePeriod: { from: "2026-12-01", to: "2026-12-23" },
      baseSalesUntil: "2026-12-23",
      baseHoles: null,
      targets: { revenueHt: "31000.00", covers: 1240 },
    });
    const input = { establishmentId: e, month: "2027-01", basis: "previous_month" as const, growthPct: "0" };
    expect((await applyBudgetFromHistory(A.ctx, { ...input, today: TODAY })).written).toBe(1);
    expect((await budgetYear(A.ctx, e, 2027))[0]!.budget?.revenueHt).toBe("31000.0000");
  });

  it("jour férié ou jour de repos habituel en fin de base : rien ne manque", async () => {
    const holiday = await january(await restaurant("Fermé à Noël", "2026-12-24"));
    expect([holiday.basePeriod.to, holiday.baseSalesUntil]).toEqual(["2026-12-25", null]);
    // Fermé le jeudi : le 24 décembre 2026 est un jeudi.
    const thursday = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay() !== 4;
    const rest = await january(await restaurant("Fermé le jeudi", "2026-12-23", thursday));
    expect([rest.basePeriod.to, rest.baseSalesUntil]).toEqual(["2026-12-25", null]);
  });

  it("moins de 7 jours reçus dans le mois : refusé, avec la date de la dernière vente", async () => {
    const e = await restaurant("Import arrêté", "2026-12-05");
    await expect(january(e)).rejects.toThrow("Dernière vente reçue le 05/12/2026");
    const input = { establishmentId: e, month: "2027-01", basis: "previous_month" as const, growthPct: "0" };
    expect(await applyBudgetFromHistory(A.ctx, { ...input, today: TODAY })).toEqual({ written: 0, skipped: 1 });
  });

  it("trou au milieu du mois : dit à l'écran (C19-264)", async () => {
    const e = await restaurant("Trou", "2026-12-25", (d) => d < "2026-12-09" || d > "2026-12-13");
    expect((await january(e)).baseHoles).toContain("du 09/12/2026 au 13/12/2026, 5 jours d'ouverture");
  });
});
