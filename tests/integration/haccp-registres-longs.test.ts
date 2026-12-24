/** Registres longs (audit 360° HACCP, C01-060 et C01-061) : rien n'est coupé sans le dire, chaque ligne reste atteignable. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { correctiveCounts, listCorrectiveActions, openCorrectiveActionTx } from "@/lib/services/haccp/haccp-corrective";
import { listKitchenLabels } from "@/lib/services/haccp/kitchen-labels";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const NOW = new Date("2026-12-20T12:00:00Z");

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Registres longs");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Registres SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie longue" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("registres longs", () => {
  it("un mois de 230 étiquettes est lu en entier", async () => {
    await db.insert(schema.kitchenLabels).values(
      Array.from({ length: 230 }, (_, i) => ({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        kind: "production" as const,
        productLabel: "Sauce",
        lotNumber: `L-${String(i).padStart(4, "0")}`,
        producedAt: new Date(NOW.getTime() - i * 3_600_000),
        dlc: "2026-12-23",
        shelfLifeDays: 3,
        format: "62x100",
        printedBy: A.userId,
      })),
    );
    const rows = await listKitchenLabels(A.ctx, est, {}, NOW);
    expect(rows).toHaveLength(230);
    expect(rows.at(-1)!.lotNumber).toBe("L-0229");
  });

  it("les écarts se lisent page par page, sans trou ni doublon, avec le total exact", async () => {
    // Même heure pour tous : l'ordre doit rester stable d'une page à l'autre.
    for (let i = 0; i < 45; i++)
      await openCorrectiveActionTx(db, {
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        source: "releves_manquants",
        dedupKey: `test:${i}`,
        title: `Écart ${i}`,
        detail: "Fictif",
        detectedAt: NOW,
      });
    expect(await correctiveCounts(A.ctx, est)).toEqual({ ouvertes: 45, closes: 0 });
    const pages = await Promise.all(
      [0, 20, 40].map((offset) => listCorrectiveActions(A.ctx, [est], { limit: 20, offset })),
    );
    expect(pages.map((p) => p.length)).toEqual([20, 20, 5]);
    expect(new Set(pages.flat().map((r) => r.action.id)).size).toBe(45);
    await expect(correctiveCounts(B.ctx, est)).rejects.toThrow();
  });
});
