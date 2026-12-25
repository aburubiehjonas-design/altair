/** Ventes détaillées : les jours dont les ventes ne sont pas encore reçues, lus avec le seul droit de voir les ventes (C19-181). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { addDaysIso } from "@/lib/reports/period";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { lateSalesSeen } from "@/lib/services/finance/forecast";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;

/** Dernière vente reçue : le mardi 15/12/2026. */
const DERNIER = "2026-12-15";
const SEMAINE = { from: "2026-12-11", to: "2026-12-17" };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Retard");
  B = await makeTenant("Voisin");
  const companyId = (await createCompany(A.ctx, { legalName: "Retard SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId, name: "Table Fictive" })).id;
  const [batch] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      source: "csv",
      fileName: "caisse.csv",
      fileSha256: "retard",
      rowCount: 60,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: addDaysIso(DERNIER, -59),
      periodTo: DERNIER,
      status: "completed",
      importedBy: A.ctx.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  await db.insert(schema.salesEntries).values(
    Array.from({ length: 60 }, (_, i) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      batchId: batch!.id,
      businessDate: addDaysIso(DERNIER, -i),
      ticketRef: `T${i}`,
      formatVersion: 2,
      product: "Plat fictif",
      quantity: "10",
      amountHt: "100.00",
      vatRate: "0.1000",
      vatAmount: "10.00",
      amountTtc: "110.00",
      covers: 10,
      rowHash: `retard-${i}`,
    })),
  );
});
afterAll(async () => {
  await pool.end();
});

describe("ventes récentes pas encore reçues", () => {
  it("nomme le restaurant en retard, avec le seul droit de voir les ventes", async () => {
    const vendeur = { ...A.ctx, role: "manager", permissions: new Set(["sales.view"]) } as AccessContext;
    for (const ctx of [A.ctx, vendeur])
      expect(await lateSalesSeen(ctx, [est], SEMAINE, "2026-12-18")).toMatchObject([{ id: est, until: DERNIER }]);
  });
  it("rien à signaler quand tout est reçu", async () => {
    expect(await lateSalesSeen(A.ctx, [est], { from: "2026-12-09", to: DERNIER }, "2026-12-16")).toEqual([]);
  });
  it("ne lit que les établissements permis", async () => {
    await expect(lateSalesSeen(B.ctx, [est], SEMAINE, "2026-12-18")).rejects.toThrow();
    const sans = { ...A.ctx, role: "staff", permissions: new Set() } as AccessContext;
    expect(await lateSalesSeen(sans, [est], SEMAINE, "2026-12-18")).toEqual([]);
  });
});
