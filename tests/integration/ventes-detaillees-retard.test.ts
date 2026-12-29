/** Ventes détaillées : les jours dont les ventes ne sont pas encore reçues, lus avec le seul droit de voir les ventes (C19-181). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { addDaysIso } from "@/lib/reports/period";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { enteredClosures, lateSalesSeen } from "@/lib/services/finance/forecast";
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
  it("C07-271 : le jour de fermeture change : les semaines passées gardent l'ancien", async () => {
    const S = schema.haccpDaySettings;
    // Fermé le jeudi (3) jusqu'au 18, le mercredi (2) ensuite : le mercredi 16 manque vraiment, le jeudi 17 non.
    await db.insert(S).values({ organizationId: A.ctx.organizationId, establishmentId: est, closedWeekdays: [2] });
    await db.insert(schema.auditLog).values({
      organizationId: A.ctx.organizationId,
      userId: A.ctx.userId,
      action: "haccp_day_settings.closed_days",
      entityType: "haccp_day_settings",
      entityId: est,
      before: { closedWeekdays: [3] },
      after: { closedWeekdays: [2] },
      createdAt: new Date("2026-12-18T10:00:00Z"),
    } as never);
    const lu = await enteredClosures(A.ctx, [est], { from: "2026-12-16", to: "2026-12-24" }, db, true);
    expect(lu.map((c) => c.date)).toEqual(["2026-12-17", "2026-12-23"]);
    expect(await lateSalesSeen(A.ctx, [est], { from: "2026-12-16", to: "2026-12-16" }, "2026-12-18")).toHaveLength(1);
    expect(await lateSalesSeen(A.ctx, [est], { from: "2026-12-17", to: "2026-12-17" }, "2026-12-18")).toEqual([]);
    await db.delete(S).where(eq(S.establishmentId, est));
  });
  it("ne lit que les établissements permis", async () => {
    await expect(lateSalesSeen(B.ctx, [est], SEMAINE, "2026-12-18")).rejects.toThrow();
    const sans = { ...A.ctx, role: "staff", permissions: new Set() } as AccessContext;
    expect(await lateSalesSeen(sans, [est], SEMAINE, "2026-12-18")).toEqual([]);
  });
});
