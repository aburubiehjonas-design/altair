import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { addDays, weekdayOf } from "@/lib/finance";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { revenueForecast } from "@/lib/services/finance/forecast";
import { importSalesFile } from "@/lib/services/finance/sales";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour88");
  const co = await createCompany(A.ctx, { legalName: "Tour 88 SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
  // Ouvert tous les jours jusqu'en août 2026, fermé le lundi ensuite ; ventes reçues jusqu'au 1er décembre.
  const lines = ["date;reference;categorie;montant_ttc;taux_tva;couverts"];
  for (let d = "2025-09-01"; d <= "2026-12-01"; d = addDays(d, 1))
    if (d < "2026-09-01" || weekdayOf(d) !== 1) lines.push(`${d};T${d};Cuisine;110,00;10;4`);
  await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "ventes.csv",
    content: lines.join("\n"),
    today: "2026-12-02",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("prévision demandée longtemps à l'avance (C19-266)", () => {
  it("janvier vu début décembre : les lundis fermés depuis septembre restent à zéro", async () => {
    const f = await revenueForecast(A.ctx, [est], { from: "2027-01-01", to: "2027-01-31" });
    const mondays = f.days.filter((d) => weekdayOf(d.date) === 1);
    expect(mondays.map((d) => d.revenue.value)).toEqual(["0.00", "0.00", "0.00", "0.00"]);
    expect(mondays[0]!.revenue.warnings[0]).toContain("Ouvert le lundi l'an dernier");
    // 27 jours ouverts à 100 € HT.
    expect(f.total.value).toBe("2700.00");
  });
});
