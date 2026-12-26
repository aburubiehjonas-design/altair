import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { listCleaningRecords, recordCleaning } from "@/lib/services/haccp/haccp-nettoyage-releves";
import { saveCleaningTask, saveZone } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { makeTenant, resetTestDatabase } from "./helpers";

/** HX-16 (audit HACCP v0.610) : validation en un geste gardée, mais pas de revalidation le même jour ni d'heure future. */
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, t1: string, t2: string, t3: string, svc: string;
const morning = new Date("2026-12-15T10:00:00Z"); // 11 h à Paris
const evening = new Date("2026-12-15T19:00:00Z"); // 20 h à Paris
const all = { from: "2020-01-01", to: "2030-12-31" };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Nettoyage");
  const co = await createCompany(A.ctx, { legalName: "Nett SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
  const zone = await saveZone(A.ctx, null, { establishmentId: est, name: "Cuisine" });
  t1 = (await saveCleaningTask(A.ctx, null, { zoneId: zone.id, name: "Plan de travail", frequency: "jour" })).id;
  t2 = (await saveCleaningTask(A.ctx, null, { zoneId: zone.id, name: "Sol", frequency: "jour" })).id;
  t3 = (await saveCleaningTask(A.ctx, null, { zoneId: zone.id, name: "Hotte", frequency: "semaine" })).id;
  svc = (await saveCleaningTask(A.ctx, null, { zoneId: zone.id, name: "Trancheuse", frequency: "service" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("HX-16 : nettoyage validé en masse", () => {
  it("validation rapide de plusieurs postes : une ligne par poste, avec qui et quand", async () => {
    expect(await recordCleaning(A.ctx, { establishmentId: est, taskIds: [t1, t2] }, db, {}, morning)).toBe(2);
    const rows = await listCleaningRecords(A.ctx, [est], all);
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.record.recordedBy === A.ctx.userId && r.record.doneAt)).toBe(true);
    const { rows: audit } = await pool.query(
      `SELECT count(*)::int AS n FROM audit_log WHERE action = 'cleaning.record' AND organization_id = $1`,
      [A.org.id],
    );
    expect(audit[0].n).toBe(2);
  });
  it("tout recocher le même jour : les postes déjà faits ne sont pas revalidés, seul le nouveau compte", async () => {
    expect(await recordCleaning(A.ctx, { establishmentId: est, taskIds: [t1, t2, t3] }, db, {}, morning)).toBe(1);
    await expect(recordCleaning(A.ctx, { establishmentId: est, taskIds: [t1, t2] }, db, {}, morning)).rejects.toThrow(
      /déjà validés aujourd'hui/,
    );
    expect(await listCleaningRecords(A.ctx, [est], all)).toHaveLength(3);
  });
  it("heure future (saisie hors ligne) refusée", async () => {
    await expect(
      recordCleaning(
        A.ctx,
        {
          establishmentId: est,
          taskIds: [svc],
          offline: { at: "2026-12-15T12:00:00.000Z", clientRef: "33333333-3333-4333-8333-333333333333" },
        },
        db,
        {},
        morning,
      ),
    ).rejects.toThrow(/futur/);
  });
  it("« après chaque service » : un passage le midi, un 2e le soir, pas de 3e", async () => {
    expect(await recordCleaning(A.ctx, { establishmentId: est, taskIds: [svc] }, db, {}, morning)).toBe(1);
    await expect(recordCleaning(A.ctx, { establishmentId: est, taskIds: [svc] }, db, {}, morning)).rejects.toThrow(
      /déjà validé/,
    );
    expect(await recordCleaning(A.ctx, { establishmentId: est, taskIds: [svc] }, db, {}, evening)).toBe(1);
    await expect(recordCleaning(A.ctx, { establishmentId: est, taskIds: [svc] }, db, {}, evening)).rejects.toThrow(
      /déjà validé/,
    );
  });
  it("le lendemain, les postes quotidiens se valident à nouveau", async () => {
    const next = new Date("2026-12-16T10:00:00Z");
    expect(await recordCleaning(A.ctx, { establishmentId: est, taskIds: [t1, t2] }, db, {}, next)).toBe(2);
  });
});
