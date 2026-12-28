/** Registres longs (audit 360° HACCP, C01-060 et C01-061) : rien n'est coupé sans le dire, chaque ligne reste atteignable. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { correctiveCounts, listCorrectiveActions } from "@/lib/services/haccp/haccp-corrective";
import { openCorrectiveActionTx } from "@/lib/services/haccp/haccp-corrective-commun";
import { listKitchenLabels } from "@/lib/services/haccp/kitchen-labels";
import { listReadings, readingCounts } from "@/lib/services/haccp/haccp-temperatures";
import { haccpHistory, haccpHistoryPage } from "@/lib/services/haccp/haccp-history";
import { startTiacSuspicion } from "@/lib/services/haccp/haccp-alerts";
import { openRecallAlerts, recallOverview } from "@/lib/services/haccp/product-recalls";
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
        // Deux plus anciens que les autres, pour l'ordre de la liste.
        detectedAt: new Date(NOW.getTime() - (i === 7 ? 9 : i === 8 ? 5 : 0) * 86_400_000),
      });
    expect(await correctiveCounts(A.ctx, est)).toEqual({ ouvertes: 45, closes: 0 });
    const pages = await Promise.all(
      [0, 20, 40].map((offset) => listCorrectiveActions(A.ctx, [est], { limit: 20, offset })),
    );
    expect(pages.map((p) => p.length)).toEqual([20, 20, 5]);
    expect(new Set(pages.flat().map((r) => r.action.id)).size).toBe(45);
    await expect(correctiveCounts(B.ctx, est)).rejects.toThrow();
    // C16-304 : l'action proposée attend une réponse, elle est en tête ; la relance ouvre la liste du plus ancien au plus récent.
    const CA = schema.haccpCorrectiveActions;
    await db
      .update(CA)
      .set({ proposedAction: "Porte refermée", proposedAt: NOW, proposedBy: A.userId })
      .where(and(eq(CA.establishmentId, est), eq(CA.title, "Écart 8")));
    const first = async (oldest?: boolean) =>
      (await listCorrectiveActions(A.ctx, [est], { status: "ouvertes", oldest, limit: 20 })).map((r) => r.action.title);
    expect((await first())[0]).toBe("Écart 8");
    expect((await first(true)).slice(0, 2)).toEqual(["Écart 8", "Écart 7"]);
  });

  it("C01-068 : 6 000 relevés de sonde sont comptés, et la dernière page montre le plus ancien", async () => {
    const [frigo, bar] = await db
      .insert(schema.equipment)
      .values(
        ["Frigo cuisine", "Bar"].map((name) => ({
          organizationId: A.ctx.organizationId,
          establishmentId: est,
          name,
          kind: "refrigerateur" as const,
          createdBy: A.userId,
        })),
      )
      .returning();
    const start = Date.parse("2026-11-01T12:00:00Z");
    const rows = Array.from({ length: 6000 }, (_, i) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      // Le tout premier relevé, hors plage, est sur l'autre équipement : c'est lui que l'ancienne page oubliait.
      equipmentId: i === 0 ? bar!.id : frigo!.id,
      temperature: i === 0 ? "9.0" : "3.0",
      tempMin: "0",
      tempMax: "4",
      conform: i !== 0,
      correctiveAction: i === 0 ? "Produits déplacés" : null,
      readAt: new Date(start + i * 300_000),
      recordedBy: A.userId,
    }));
    for (let i = 0; i < rows.length; i += 2000)
      await db.insert(schema.temperatureReadings).values(rows.slice(i, i + 2000));
    const period = { from: "2026-11-01", to: "2026-11-30" };
    expect(await readingCounts(A.ctx, [est], period)).toEqual({ total: 6000, nonConform: 1, ecarts: 1, cancelled: 0 });
    const last = await listReadings(A.ctx, [est], period, { limit: 100, offset: 5900 });
    expect(last).toHaveLength(100);
    expect(last.at(-1)!.equipmentName).toBe("Bar");
    // C10-146 : une page choisit ses lignes avant leurs noms ; mises bout à bout, les pages redonnent la liste entière.
    const jour = { from: "2026-11-01", to: "2026-11-02" };
    const tout = await listReadings(A.ctx, [est], jour);
    const pages = [];
    for (let offset = 0; offset < tout.length; offset += 150)
      pages.push(...(await listReadings(A.ctx, [est], jour, { limit: 150, offset })));
    expect(tout.length).toBeGreaterThan(300);
    expect(pages).toEqual(tout);

    const h = await haccpHistoryPage(A.ctx, [est], "temperatures", period, { page: "60", size: 100 });
    expect(h).toMatchObject({ page: 60, pages: 60, active: 6000, nonConform: 1, cut: null });
    expect(h.shown.at(-1)).toMatchObject({ item: "Bar", conform: false });
    // La recherche se fait en base : elle trouve aussi ce qui dépasse les 5 000 derniers.
    expect((await haccpHistoryPage(A.ctx, [est], "temperatures", period, { q: "bar", size: 100 })).active).toBe(1);
    expect(await haccpHistory(A.ctx, [est], "temperatures", period, "bar")).toHaveLength(1);
    expect((await haccpHistoryPage(A.ctx, [est], "temperatures", period, { q: "zzz", size: 100 })).active).toBe(0);
    await expect(readingCounts(B.ctx, [est], period)).rejects.toThrow();
  });

  it("C01-070 : un rappel ancien jamais traité reste visible derrière 210 rappels plus récents", async () => {
    const recalls = await db
      .insert(schema.productRecalls)
      .values(
        Array.from({ length: 211 }, (_, i) => ({
          sourceId: 900_000 + i,
          label: `Produit fictif ${i}`,
          publishedAt: new Date(NOW.getTime() - i * 86_400_000),
        })),
      )
      .returning();
    const byRef = [...recalls].sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());
    for (const [i, r] of byRef.entries())
      await openCorrectiveActionTx(db, {
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        source: "rappel_produit",
        sourceId: r.id,
        dedupKey: `rappel:${i}`,
        title: "Rappel produit (à vérifier) : fictif",
        detail: "Fictif",
        detectedAt: r.publishedAt,
      });
    const { mine } = await recallOverview(A.ctx, est);
    expect(mine).toHaveLength(211);
    expect(mine.at(-1)!.label).toBe("Produit fictif 210");
  });

  it("C01-073 : le bandeau rouge garde un rappel certain et ancien derrière 211 rappels à vérifier", async () => {
    const [sure] = await db
      .insert(schema.productRecalls)
      .values({ sourceId: 950_000, label: "Fromage rappelé", publishedAt: new Date("2025-01-10T08:00:00Z") })
      .returning();
    await openCorrectiveActionTx(db, {
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      source: "rappel_produit",
      sourceId: sure!.id,
      dedupKey: "rappel:certain",
      title: "Rappel produit (concerné) : Fromage rappelé",
      detail: "Fictif",
      detectedAt: sure!.publishedAt,
    });
    const alerts = await openRecallAlerts(A.ctx, est);
    expect(alerts).toHaveLength(212);
    expect(alerts[0]).toMatchObject({ label: "Fromage rappelé", strength: "certain" });
  });

  it("C01-072 : intoxication, les plats témoins du jour du repas sont trouvés derrière 260 étiquettes", async () => {
    const label = (kind: "production" | "temoin", productLabel: string, lotNumber: string, producedAt: string) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      kind,
      productLabel,
      lotNumber,
      producedAt: new Date(producedAt),
      dlc: "2026-10-20",
      shelfLifeDays: 5,
      format: "62x29",
      printedBy: A.userId,
    });
    await db.insert(schema.kitchenLabels).values([
      ...Array.from({ length: 260 }, (_, i) =>
        label("production", "Sauce", `P-${i}`, i % 2 ? "2026-10-08T09:00:00Z" : "2026-10-09T09:00:00Z"),
      ),
      label("temoin", "Potage", "T-VEILLE", "2026-10-09T10:00:00Z"),
      label("temoin", "Blanquette", "T-MIDI", "2026-10-10T10:00:00Z"),
      // 1 h du matin le 11 : encore le service du 10.
      label("temoin", "Crème brûlée", "T-NUIT", "2026-10-10T23:00:00Z"),
    ]);
    const r = await startTiacSuspicion(
      A.ctx,
      { establishmentId: est, mealDate: "2026-10-10", dishes: "Blanquette" },
      NOW,
    );
    expect(r.witnesses.map((w) => w.lotNumber)).toEqual(["T-MIDI", "T-NUIT", "T-VEILLE"]);
    expect(r.productions).toHaveLength(260);
    const list = await listCorrectiveActions(A.ctx, [est], { limit: 500 });
    const detail = list.find((x) => x.action.id === r.actionId)!.action.detail!;
    expect(detail).toContain("3 plats témoins : Blanquette (T-MIDI), Crème brûlée (T-NUIT), Potage (T-VEILLE).");
  });
});
