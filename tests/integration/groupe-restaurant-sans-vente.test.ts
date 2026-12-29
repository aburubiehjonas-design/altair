import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { addDays } from "@/lib/finance";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { salesArrivals } from "@/lib/services/finance/forecast";
import { importSalesFile } from "@/lib/services/finance/sales";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let bistrot: string, neuf: string;
const nov = { from: "2026-11-01", to: "2026-11-30" };

const sell = async (establishmentId: string, from: string, to: string) => {
  const lines = ["date;reference;categorie;montant_ttc;taux_tva;couverts"];
  for (let d = from; d <= to; d = addDays(d, 1)) lines.push(`${d};T${d};Cuisine;110,00;10;4`);
  await importSalesFile(A.ctx, { establishmentId, fileName: "v.csv", content: lines.join("\n"), today: "2026-12-02" });
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Groupe");
  const co = await createCompany(A.ctx, { legalName: "Groupe SAS" });
  bistrot = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
  neuf = (await createEstablishment(A.ctx, { companyId: co.id, name: "Neuf" })).id;
  await sell(bistrot, "2026-10-01", "2026-11-30");
});
afterAll(async () => {
  await pool.end();
});

describe("groupe dont un restaurant n'a aucune vente (C07-231)", () => {
  it("le restaurant est nommé dans la vue du groupe, pas dans la sienne", async () => {
    expect(await salesArrivals(A.ctx, [bistrot, neuf], nov, "2026-12-01")).toEqual({
      late: [],
      holes: [],
      silent: [neuf],
    });
    expect((await salesArrivals(A.ctx, [neuf], nov, "2026-12-01")).silent).toEqual([]);
  });

  it("dès sa première vente, il n'est plus signalé", async () => {
    await sell(neuf, "2026-11-20", "2026-11-30");
    expect((await salesArrivals(A.ctx, [bistrot, neuf], nov, "2026-12-01")).silent).toEqual([]);
  });
});
