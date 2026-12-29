/** Finance, tour 199 : un prix ou un loyer qui change (C19-514 abonnement, C19-516 loyer révisé en trésorerie). */
import { afterAll, beforeAll, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { cashPosition } from "@/lib/services/finance/cash-position";
import { addDays } from "@/lib/finance";
import { importSalesFile } from "@/lib/services/finance/sales";
import { createExpense, stopExpense } from "@/lib/services/finance/expenses";
import { subscriptionsOverview } from "@/lib/services/finance/subscriptions";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { makeTenant, resetTestDatabase } from "./helpers";

const TODAY = "2026-12-29";
let A: Awaited<ReturnType<typeof makeTenant>>;
let est = "";

const charge = (o: { category: string; label: string; start: string; ht: string; recurrence?: string }) =>
  createExpense(A.ctx, {
    establishmentId: est,
    category: o.category,
    label: o.label,
    supplier: "",
    periodStart: o.start,
    periodEnd: o.recurrence ? "" : o.start,
    recurrence: o.recurrence ?? "none",
    recurrenceUntil: "",
    amountHt: o.ht,
    vatRate: "20",
    dataStatus: "real_unvalidated",
  } as Parameters<typeof createExpense>[1]);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour199");
  const co = await createCompany(A.ctx, { legalName: "Tour 199 SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Loyer révisé" })).id;
  // Neuf semaines de ventes par carte : la trésorerie n'ajoute les sorties habituelles qu'avec des encaissements.
  const lignes = Array.from(
    { length: 63 },
    (_, i) => `vente;${addDays(TODAY, i - 63)};12:00;V${i};Cuisine;110,00;10;100,00;CB`,
  );
  const lu = await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "caisse.csv",
    content: [
      "type_ligne;date;heure;reference;categorie;montant_ttc;taux_tva;montant_ht;mode_paiement",
      ...lignes,
    ].join("\n"),
    today: TODAY,
  });
  expect(lu.ok).toBe(true);
});
afterAll(() => pool.end());

it("abonnement dont le prix monte de 25 % : il reste dans la liste et dans le total, avec sa hausse", async () => {
  for (const [m, ht] of [
    ["08", "80"],
    ["09", "80"],
    ["10", "80"],
    ["11", "80"],
    ["12", "100"],
  ])
    await charge({ category: "telecom_software", label: "Logiciel de caisse", start: `2026-${m}-05`, ht: ht! });
  const s = await subscriptionsOverview(A.ctx, [est], TODAY);
  expect(s.list).toHaveLength(1);
  expect(s.list[0]).toMatchObject({ lastHt: "100.00", increasePct: "25.0" });
  expect(s.totals.monthlyHt).toBe("100.00");
});

it("loyer révisé au 1er janvier : le passé garde l'ancien, la trésorerie prévoit le nouveau", async () => {
  const ancien = await charge({
    category: "rent",
    label: "Loyer",
    start: "2026-01-01",
    ht: "2000",
    recurrence: "monthly",
  });
  const loyers = async () =>
    (await cashPosition(A.ctx, est, TODAY, 60)).due
      .filter((d) => d.label.startsWith("Loyer"))
      .map((d) => [d.date, d.amount]);
  expect(await loyers()).toEqual([
    ["2027-01-01", "-2000.00"],
    ["2027-02-01", "-2000.00"],
  ]);
  await stopExpense(A.ctx, { id: ancien.id, lastDay: "2026-12-31" });
  // Arrêté sans remplaçant : la prévision reste prudente.
  expect(await loyers()).toHaveLength(2);
  await charge({ category: "rent", label: "Loyer révisé", start: "2027-01-01", ht: "2090", recurrence: "monthly" });
  expect(await loyers()).toEqual([
    ["2027-01-01", "-2090.00"],
    ["2027-02-01", "-2090.00"],
  ]);
  const loyerDe = async (from: string, to: string) =>
    (await getOperatingResult(A.ctx, [est], { from, to })).chargesByCategory.find((c) => c.category === "rent")
      ?.amountHt;
  expect(await loyerDe("2026-12-01", "2026-12-31")).toBe("2000.00");
  expect(await loyerDe("2027-01-01", "2027-01-31")).toBe("2090.00");
});
