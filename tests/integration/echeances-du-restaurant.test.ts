import { afterAll, beforeAll, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { listAlerts } from "@/lib/services/core/alerts";
import { saveCashSettings } from "@/lib/services/finance/cash-position";
import { aLaDate } from "../aides/horloge";
import { makeTenant, resetTestDatabase } from "./helpers";

aLaDate("2027-01-15T11:00:00Z");
let A: Awaited<ReturnType<typeof makeTenant>>;
let nord: string, sud: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Echeances");
  const co = (await createCompany(A.ctx, { legalName: "Deux Salles SAS" })).id;
  const autre = (await createCompany(A.ctx, { legalName: "Autre Société SAS" })).id;
  // Deux restaurants du même nom, chacun avec son jour de TVA ; un troisième dans une autre société.
  nord = (await createEstablishment(A.ctx, { companyId: co, name: "Chez Nino" })).id;
  sud = (await createEstablishment(A.ctx, { companyId: co, name: "Chez Nino" })).id;
  const loin = (await createEstablishment(A.ctx, { companyId: autre, name: "Chez Léa" })).id;
  for (const [id, jour] of [
    [nord, "18"],
    [sud, "20"],
    [loin, "21"],
  ] as const)
    await saveCashSettings(A.ctx, id, { vatRegime: "monthly", vatDueDay: jour } as never);
});
afterAll(() => pool.end());

it("les alertes d'un restaurant ne portent que ses échéances (C12-369)", async () => {
  const tva = async (ids: string[]) =>
    (await listAlerts(A.ctx, ids, "2027-01-15")).filter((a) => a.kind === "echeance" && /TVA/.test(JSON.stringify(a)));
  expect(await tva([nord])).toHaveLength(1);
  expect(await tva([sud])).toHaveLength(1);
  expect(JSON.stringify(await tva([nord]))).not.toContain("Autre Société");
  expect(await tva([nord, sud])).toHaveLength(2);
});
