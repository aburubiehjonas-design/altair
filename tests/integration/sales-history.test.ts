import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { getSalesHistory, importSalesHistory } from "@/lib/services/finance/sales-history";
import { budgetFromHistory } from "@/lib/services/finance/budget";
import type { CashpadSynthese, HistoryRow } from "@/lib/imports/cashpad-synthese";
import { makeTenant, resetTestDatabase } from "./helpers";

// Historique mensuel (v0.657.0) : totaux d'exports « Synthèse » Cashpad, rangés à part des ventes. Chiffres inventés.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const row = (over: Partial<HistoryRow>): HistoryRow => ({
  month: "2026-01-01",
  kind: "total",
  category: "",
  label: "",
  quantity: null,
  amountHt: null,
  vat: null,
  amountTtc: null,
  tickets: null,
  covers: null,
  ...over,
});
const data = (rows: HistoryRow[]): CashpadSynthese => ({
  reports: ["Chiffre d'affaire"],
  basis: "HT",
  period: null,
  rows,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Histo");
  B = await makeTenant("Voisin");
  const co = (await createCompany(A.ctx, { legalName: "Bistrot SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId: co, name: "Bistrot" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("historique mensuel des ventes", () => {
  it("enregistre, remplace au nouvel import du même mois, n'écrit jamais dans les ventes", async () => {
    const r = await importSalesHistory(A.ctx, {
      establishmentId: est,
      fileName: "ca.xlsx",
      data: data([
        row({ amountHt: "1000.5", tickets: 50, covers: 40 }),
        row({ month: "2026-02-01", amountHt: "900" }),
        row({ kind: "product", category: "PLATS", label: "Burger", quantity: "10", amountHt: "150" }),
      ]),
    });
    expect(r).toMatchObject({ months: 2, rows: 3, firstMonth: "2026-01-01", lastMonth: "2026-02-01" });
    await importSalesHistory(A.ctx, {
      establishmentId: est,
      fileName: "ca-corrige.xlsx",
      data: data([row({ amountHt: "1010", tickets: 51, covers: 40 })]),
    });
    const rows = await getSalesHistory(A.ctx, est);
    expect(rows).toHaveLength(3);
    const jan = rows.find((x) => x.kind === "total" && x.month === "2026-01-01")!;
    expect(jan).toMatchObject({ amountHt: "1010.0000", tickets: 51, fileName: "ca-corrige.xlsx" });
    expect((await getSalesHistory(A.ctx, est, { kinds: ["product"] })).map((x) => x.label)).toEqual(["Burger"]);
    expect(await db.select().from(schema.salesEntries).where(eq(schema.salesEntries.establishmentId, est))).toEqual([]);
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "sales_history.import"));
    expect(audit).toHaveLength(2);
  });

  it("un autre compte ne lit ni n'écrit l'historique de cet établissement", async () => {
    await expect(getSalesHistory(B.ctx, est)).rejects.toThrow();
    await expect(
      importSalesHistory(B.ctx, { establishmentId: est, fileName: "x.xlsx", data: data([row({ amountHt: "1" })]) }),
    ).rejects.toThrow();
  });

  it("budget depuis l'historique : sans vente ce mois-là, la base vient de l'historique importé", async () => {
    const p = await budgetFromHistory(A.ctx, est, "2027-01", "last_year", "10", "2026-12-26");
    expect(p.base).toMatchObject({ revenueHt: "1010.00", covers: "40", revenueFrom: "historique" });
    expect(p.targets.revenueHt).toBe("1111.00");
    const none = await budgetFromHistory(A.ctx, est, "2027-03", "last_year", "10", "2026-12-26");
    expect(none.base).toMatchObject({ revenueHt: null, revenueFrom: "ventes" });
  });

  it("C19-205 : deux lignes du même nom s'additionnent, deux totaux du même mois sont refusés", async () => {
    const menu = { month: "2025-06-01", kind: "product" as const, category: "MENUS", label: "Menu midi" };
    const r = await importSalesHistory(A.ctx, {
      establishmentId: est,
      fileName: "produits.xlsx",
      data: data([
        row({ ...menu, quantity: "10", amountHt: "150.10" }),
        row({ ...menu, quantity: "2.5", amountHt: "30.20" }),
      ]),
    });
    expect(r.rows).toBe(1);
    const saved = (await getSalesHistory(A.ctx, est)).filter((x) => x.month === "2025-06-01");
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ quantity: "12.5000", amountHt: "180.3000" });
    const twice = data([row({ amountHt: "1" }), row({ amountHt: "2" })]);
    await expect(importSalesHistory(A.ctx, { establishmentId: est, fileName: "x.xlsx", data: twice })).rejects.toThrow(
      /01\/2026 est présent deux fois/,
    );
  });

  it("C19-206 : un mois importé avant sa fin ne sert pas de base au budget", async () => {
    const H = schema.salesMonthHistory;
    await db
      .update(H)
      .set({ importedAt: new Date("2026-01-15T09:00:00Z") })
      .where(eq(H.month, "2026-01-01"));
    const p = await budgetFromHistory(A.ctx, est, "2027-01", "last_year", "10", "2026-12-26");
    expect(p.base.revenueHt).toBeNull();
  });
});
