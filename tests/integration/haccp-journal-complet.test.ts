import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { serviceDay } from "@/lib/haccp/service-time";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { HISTORY_MODULES, haccpHistory, haccpHistoryPage } from "@/lib/services/haccp/haccp-history";
import { addThermometer, recordThermometerCheck } from "@/lib/services/haccp/haccp-thermometers";
import { recordLabVisit } from "@/lib/services/haccp/lab-sampling";
import { recordVisit } from "@/lib/services/haccp/pest-control";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
const NOW = new Date();
const today = serviceDay(NOW);
const period = { from: today, to: today };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Journal");
  B = await makeTenant("JournalVoisin");
  const co = await createCompany(A.ctx, { legalName: "Journal SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Journal" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Deux" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("C01-359 : le journal complet contient tous les registres", () => {
  it("thermomètre hors tolérance : la vérification et l'écart sont au journal", async () => {
    const t = await addThermometer(A.ctx, { establishmentId: est, name: "Sonde grill" });
    await recordThermometerCheck(A.ctx, {
      thermometerId: t.id,
      measured: "3",
      action: "retire",
      performedBy: "Léa M.",
    });
    const [row] = await haccpHistory(A.ctx, [est], "thermometres", period, "grill");
    expect(row).toMatchObject({
      item: "Sonde grill",
      conform: false,
      by: "Léa M.",
      establishmentName: "Bistrot Journal",
    });
    expect(row!.action).toBeTruthy();
    const [gap] = await haccpHistory(A.ctx, [est], "ecarts", period, "grill");
    expect(gap).toMatchObject({ value: "Clos", conform: null });
    expect(gap!.by).toMatch(/clos par/);
  });

  it("nuisibles et laboratoire : au jour, un résultat attendu n'est pas « conforme »", async () => {
    await recordVisit(A.ctx, { establishmentId: est, visitOn: today, activity: "aucune", products: "Gel appât" });
    await recordLabVisit(A.ctx, { establishmentId: est, visitOn: today, samples: "Mousse au chocolat" });
    const [p] = await haccpHistory(A.ctx, [est], "nuisibles", period);
    expect(p).toMatchObject({ value: "Aucune activité", hasTime: false });
    expect(serviceDay(p!.at)).toBe(today);
    expect(p!.detail).toContain("Gel appât");
    const [l] = await haccpHistory(A.ctx, [est], "laboratoire", period, "chocolat");
    expect(l).toMatchObject({ conform: null, hasTime: false });
  });

  it("chaque registre s'ouvre, l'autre restaurant et l'autre société ne voient rien", async () => {
    for (const { code } of HISTORY_MODULES) {
      expect((await haccpHistoryPage(A.ctx, [est], code, period, { size: 100 })).page).toBe(1);
      expect(await haccpHistory(A.ctx, [est2], code, period)).toEqual([]);
      await expect(haccpHistory(B.ctx, [est], code, period)).rejects.toThrow(PermissionDeniedError);
    }
  });
});
