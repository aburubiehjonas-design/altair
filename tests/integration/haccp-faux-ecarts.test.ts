/**
 * C01-058 (audit 360° HACCP) : « Relevés de température incomplets » s'ouvrait chaque jour, même quand tout était fait.
 * La passe automatique compte maintenant les relevés du bon équipement, et un responsable clôt les écarts ouverts à tort.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { openCorrectiveActionTx } from "@/lib/services/haccp/haccp-corrective-commun";
import { runHaccpAutomation } from "@/lib/services/haccp/haccp-corrective-auto";
import { closeFalseReadingGaps, falseReadingGaps, FALSE_GAP_TEXT } from "@/lib/services/haccp/haccp-false-gaps";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, frigo: string, congel: string;
const CA = schema.haccpCorrectiveActions;
// Décembre 2026 : Paris = UTC + 1.
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+01:00`);
const releve = (equipmentId: string, day: string, hhmm: string, saisi?: Date) =>
  db.insert(schema.temperatureReadings).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    equipmentId,
    temperature: "3",
    conform: true,
    readAt: at(day, hhmm),
    createdAt: saisi ?? at(day, hhmm),
    recordedBy: A.userId,
  } as typeof schema.temperatureReadings.$inferInsert);
const ouvrir = (day: string, detectedAt: Date) =>
  openCorrectiveActionTx(db, {
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    source: "releves_manquants",
    dedupKey: `releves_manquants:${est}:${day}`,
    title: `Relevés de température incomplets le ${day}`,
    detail: "Frigo (0/2)",
    detectedAt,
  });
const ecart = async (day: string) =>
  (
    await db
      .select()
      .from(CA)
      .where(and(eq(CA.establishmentId, est), eq(CA.dedupKey, `releves_manquants:${est}:${day}`)))
  )[0];

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Faux écarts");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Relevés SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie des relevés" })).id;
  const base = { establishmentId: est, tempMin: "0", tempMax: "4", kind: "refrigerateur" as const };
  frigo = (await saveEquipment(A.ctx, null, { ...base, name: "Frigo", readingsPerDay: 2 })).id;
  congel = (await saveEquipment(A.ctx, null, { ...base, name: "Armoire", readingsPerDay: 1 })).id;
  await db.update(schema.equipment).set({ createdAt: new Date("2026-11-20T08:00:00Z") });
});
afterAll(async () => {
  await pool.end();
});

describe("détection des relevés manquants", () => {
  it("tout est fait, dont un relevé à 0 h 30 : aucun écart", async () => {
    await releve(frigo, "2026-12-09", "11:00");
    await releve(frigo, "2026-12-10", "00:30");
    await releve(congel, "2026-12-09", "11:00");
    expect((await runHaccpAutomation(at("2026-12-10", "18:00"))).missingReadings).toBe(0);
    expect(await ecart("2026-12-09")).toBeUndefined();
  });
  it("un relevé oublié : seul l'équipement incomplet est cité, avec le bon compte", async () => {
    await releve(frigo, "2026-12-10", "11:00");
    await releve(congel, "2026-12-10", "11:00");
    expect((await runHaccpAutomation(at("2026-12-11", "18:00"))).missingReadings).toBe(1);
    const a = await ecart("2026-12-10");
    expect(a!.detail).toContain("Frigo (1/2)");
    expect(a!.detail).not.toContain("Armoire");
  });
});

describe("écarts déjà ouverts à tort", () => {
  it("seuls ceux dont tout était fait à l'ouverture sont clos, signés et expliqués", async () => {
    // Le 7 : tout était fait. Le 8 : le second relevé n'est arrivé qu'après l'ouverture. Le 10 : vrai oubli (ci-dessus).
    await releve(frigo, "2026-12-07", "11:00");
    await releve(frigo, "2026-12-07", "19:00");
    await releve(congel, "2026-12-07", "11:00");
    const faux = await ouvrir("2026-12-07", at("2026-12-08", "05:00"));
    await releve(frigo, "2026-12-08", "11:00");
    await releve(frigo, "2026-12-08", "19:00", at("2026-12-09", "10:00"));
    await releve(congel, "2026-12-08", "11:00");
    await ouvrir("2026-12-08", at("2026-12-09", "05:00"));

    expect(await falseReadingGaps(A.ctx, est)).toEqual([faux]);
    // Ni un salarié ni une autre société ne peut les clore.
    await expect(closeFalseReadingGaps({ ...A.ctx, role: "cuisine" }, est)).rejects.toThrow(PermissionDeniedError);
    await expect(closeFalseReadingGaps(B.ctx, est)).rejects.toThrow();
    expect(await closeFalseReadingGaps(A.ctx, est)).toBe(1);
    expect(await ecart("2026-12-07")).toMatchObject({ actionTaken: FALSE_GAP_TEXT, closedBy: A.userId });
    expect((await ecart("2026-12-08"))!.closedAt).toBeNull();
    expect((await ecart("2026-12-10"))!.closedAt).toBeNull();
    expect(await closeFalseReadingGaps(A.ctx, est)).toBe(0);
    const journal = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "haccp_corrective.close_false_gap"));
    expect(journal.map((j) => j.entityId)).toEqual([faux]);
  });

  it("C01-209 : un vrai oubli ne devient pas « à tort » quand le frigo passe ensuite à un relevé, ou n'est plus suivi", async () => {
    const base = { establishmentId: est, tempMin: "0", tempMax: "4", kind: "refrigerateur" as const, name: "Frigo" };
    await saveEquipment(A.ctx, frigo, { ...base, readingsPerDay: 1 });
    expect(await falseReadingGaps(A.ctx, est)).toEqual([]);
    await saveEquipment(A.ctx, frigo, { ...base, readingsPerDay: 1, tempTracked: false });
    expect(await falseReadingGaps(A.ctx, est)).toEqual([]);
  });
});
