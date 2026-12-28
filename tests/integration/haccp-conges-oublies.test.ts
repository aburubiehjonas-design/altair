/** Appli HACCP, tour 163 : congés jamais notés, leurs écarts se closent d'un geste ; une sonde ne dit pas qu'on a ouvert. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { joursTravailles } from "@/lib/services/haccp/haccp-activite";
import { closeCorrectiveAction } from "@/lib/services/haccp/haccp-corrective";
import { openDaysOf } from "@/lib/services/haccp/haccp-jours-ouverts";
import { runHaccpAutomation } from "@/lib/services/haccp/haccp-corrective-auto";
import { CLOSED_GAP_TEXT, congesOublies, solderCongesOublies } from "@/lib/services/haccp/haccp-conges-oublies";
import { saveClosure } from "@/lib/services/haccp/haccp-now";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, frigo: string;
const CA = schema.haccpCorrectiveActions,
  HS = schema.haccpDaySettings;
const at = (day: string, hhmm = "11:00") => new Date(`${day}T${hhmm}:00+01:00`);
const jours = (n: number, de = 5) => Array.from({ length: n }, (_, i) => `2026-01-${String(de + i).padStart(2, "0")}`);
const releve = (day: string, sensorId?: string) =>
  db.insert(schema.temperatureReadings).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    equipmentId: frigo,
    temperature: "3",
    conform: true,
    readAt: at(day),
    ...(sensorId ? { sensorId } : { recordedBy: A.userId }),
  } as typeof schema.temperatureReadings.$inferInsert);
/** La passe de chaque lendemain, comme en vrai. */
async function passes(days: string[]) {
  for (const d of days) await runHaccpAutomation(new Date(at(d, "10:00").getTime() + 86_400_000));
}
const ouverts = () =>
  db
    .select()
    .from(CA)
    .where(and(eq(CA.establishmentId, est), isNull(CA.closedAt)));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Congés oubliés");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Congés SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie fermée" })).id;
  frigo = (
    await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Frigo",
      kind: "refrigerateur",
      tempMin: "0",
      tempMax: "4",
      readingsPerDay: 1,
    })
  ).id;
  await db.update(schema.equipment).set({ createdAt: new Date("2025-11-20T08:00:00Z") });
});
beforeEach(async () => {
  await db.delete(HS);
  await db.delete(schema.temperatureReadings).catch(() => undefined);
});
afterAll(async () => {
  await pool.end();
});

describe("congés jamais notés", () => {
  it("une période sans rien est proposée, puis close d'un geste, signée, la fermeture notée", async () => {
    await passes(jours(6));
    expect(await ouverts()).toHaveLength(6);
    expect(await congesOublies(A.ctx, est)).toEqual([{ from: "2026-01-05", to: "2026-01-10", gaps: 6, noted: false }]);
    const p = { from: "2026-01-05", to: "2026-01-10" };
    await expect(congesOublies({ ...A.ctx, role: "cuisine" }, est)).rejects.toThrow(PermissionDeniedError);
    await expect(solderCongesOublies({ ...A.ctx, role: "cuisine" }, est, p)).rejects.toThrow(PermissionDeniedError);
    await expect(solderCongesOublies(B.ctx, est, p)).rejects.toThrow();
    // Une période inventée ne ferme rien.
    await expect(solderCongesOublies(A.ctx, est, { from: "2026-01-01", to: "2026-01-31" })).rejects.toThrow(/changé/);

    expect(await solderCongesOublies(A.ctx, est, p)).toBe(6);
    expect(await ouverts()).toHaveLength(0);
    const [un] = await db.select().from(CA).where(eq(CA.establishmentId, est)).limit(1);
    expect(un).toMatchObject({ actionTaken: CLOSED_GAP_TEXT, closedBy: A.userId });
    const [st] = await db.select().from(HS).where(eq(HS.establishmentId, est));
    expect(st!.closures).toEqual([{ ...p, label: "Notée au retour" }]);
    expect((await openDaysOf(db, [est], jours(6))).size).toBe(0);
    const journal = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "haccp_corrective.close_closed_day"));
    expect(journal).toHaveLength(6);
    expect(await congesOublies(A.ctx, est)).toEqual([]);
  });

  it("un jour travaillé coupe la période, et un jour ou deux sans rien restent des oublis à expliquer", async () => {
    // Du 12 au 14, rien ; le 15, une huile de travail au registre ; les 16 et 17, rien.
    await passes(jours(3, 12));
    await db.insert(schema.oilChecks).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      equipmentId: frigo,
      checkedAt: at("2026-01-15"),
      kind: "controle",
      conform: true,
      recordedBy: A.userId,
    } as typeof schema.oilChecks.$inferInsert);
    await passes(jours(3, 15));
    expect(await congesOublies(A.ctx, est)).toEqual([{ from: "2026-01-12", to: "2026-01-14", gaps: 3, noted: false }]);
    // Le 16 et le 17 notés fermés dans Heures et jours : leurs écarts se closent aussi d'un geste.
    await saveClosure(A.ctx, est, { from: "2026-01-16", to: "2026-01-17" });
    expect((await congesOublies(A.ctx, est))[0]).toEqual({
      from: "2026-01-16",
      to: "2026-01-17",
      gaps: 2,
      noted: true,
    });
    expect(await solderCongesOublies(A.ctx, est, { from: "2026-01-16", to: "2026-01-17" })).toBe(2);
    // Une partie déjà notée : seule la suite s'ajoute, sans chevauchement.
    await saveClosure(A.ctx, est, { from: "2026-01-11", to: "2026-01-12" });
    expect(await solderCongesOublies(A.ctx, est, { from: "2026-01-12", to: "2026-01-14" })).toBe(3);
    const [st] = await db.select().from(HS).where(eq(HS.establishmentId, est));
    expect(st!.closures!.map((c) => [c.from, c.to])).toEqual([
      ["2026-01-11", "2026-01-12"],
      ["2026-01-13", "2026-01-14"],
      ["2026-01-16", "2026-01-17"],
    ]);
    // Le 15 travaillé garde son écart.
    expect((await ouverts()).map((a) => a.dedupKey)).toEqual([`releves_manquants:${est}:2026-01-15`]);
  });

  it("« On est ouvert » et la proposition d'un collègue ne sont pas balayés", async () => {
    await passes(jours(5, 20));
    await db
      .insert(HS)
      .values({ establishmentId: est, organizationId: A.ctx.organizationId, openDays: ["2026-01-20"] });
    const du21 = (await ouverts()).find((a) => a.dedupKey!.endsWith("2026-01-21"))!;
    await closeCorrectiveAction({ ...A.ctx, role: "cuisine" }, du21.id, "Sonde cassée, relevé noté sur papier");
    expect(await congesOublies(A.ctx, est)).toEqual([{ from: "2026-01-22", to: "2026-01-24", gaps: 3, noted: false }]);
  });

  it("C11-172 : un jour déjà expliqué au milieu coupe la période, il n'est pas déclaré fermé", async () => {
    const days = Array.from({ length: 9 }, (_, i) => `2026-03-${String(2 + i).padStart(2, "0")}`);
    await passes(days);
    await db
      .insert(HS)
      .values({ establishmentId: est, organizationId: A.ctx.organizationId, openDays: ["2026-03-01"] });
    const du6 = (await ouverts()).find((a) => a.dedupKey!.endsWith("2026-03-06"))!;
    await closeCorrectiveAction(A.ctx, du6.id, "Ouvert ce jour-là, relevé noté sur papier");
    const periodes = [
      { from: "2026-03-07", to: "2026-03-10", gaps: 4, noted: false },
      { from: "2026-03-02", to: "2026-03-05", gaps: 4, noted: false },
    ];
    expect((await congesOublies(A.ctx, est)).filter((p) => p.from >= "2026-03")).toEqual(periodes);
    await expect(solderCongesOublies(A.ctx, est, { from: "2026-03-02", to: "2026-03-10" })).rejects.toThrow(/changé/);
    // La même chose quand c'est un collègue qui propose sa raison.
    const du4 = (await ouverts()).find((a) => a.dedupKey!.endsWith("2026-03-04"))!;
    await closeCorrectiveAction({ ...A.ctx, role: "cuisine" }, du4.id, "Sonde cassée, relevé noté sur papier");
    expect((await congesOublies(A.ctx, est)).filter((p) => p.from >= "2026-03")).toEqual([periodes[0]]);
    expect(await solderCongesOublies(A.ctx, est, periodes[0]!)).toBe(4);
    const [st] = await db.select().from(HS).where(eq(HS.establishmentId, est));
    expect(st!.closures!.map((c) => [c.from, c.to])).toEqual([["2026-03-07", "2026-03-10"]]);
  });
});

describe("jour travaillé", () => {
  it("le relevé d'une sonde ne dit pas que le restaurant a ouvert, celui d'une personne si", async () => {
    const [s] = await db
      .insert(schema.temperatureSensors)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        equipmentId: frigo,
        name: "Sonde",
        tokenHash: "essai-tour-163",
        tokenHint: "163",
        createdBy: A.userId,
      } as typeof schema.temperatureSensors.$inferInsert)
      .returning();
    await releve("2026-02-02", s!.id);
    await releve("2026-02-03");
    expect([...(await joursTravailles(db, est, ["2026-02-02", "2026-02-03", "2026-02-04"]))]).toEqual(["2026-02-03"]);
    expect((await joursTravailles(db, est, [])).size).toBe(0);
  });
});
