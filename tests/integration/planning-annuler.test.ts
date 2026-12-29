import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift, deleteShift, updateShift } from "@/lib/services/team/planning";
import { deleteShiftsById, moveShift } from "@/lib/services/team/planning-rapide";
import { restoreShifts, shiftStates } from "@/lib/services/team/planning-retablir";
import { validateShift } from "@/lib/services/team/planning-validation";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { createUser } from "@/lib/services/core/auth";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement. Audit RH du 20/12, lot 2 : « Annuler » / « Rétablir » de la grille du planning.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string, eva: string;
const MON = "2026-11-23",
  SUN = "2026-11-29";
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const states = () => shiftStates(A.ctx, est, MON, SUN);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Annuler");
  B = await makeTenant("AnnulerAutre");
  const co = await createCompany(A.ctx, { legalName: "Annuler SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Annuler Paris" })).id;
  const coB = await createCompany(B.ctx, { legalName: "Autre SAS" });
  estB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Autre Lyon" })).id;
  eva = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Eva",
      birthName: "Exemple",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "12",
      },
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("planning : Annuler / Rétablir", () => {
  it("modification annulée puis rétablie, à l'identique", async () => {
    const s = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: eva,
      date: MON,
      startTime: "11:00",
      endTime: "15:00",
      note: "Terrasse",
    });
    const [before] = await states();
    await updateShift(A.ctx, s.id, {
      establishmentId: est,
      employeeId: eva,
      date: MON,
      startTime: "12:00",
      endTime: "16:00",
    });
    const [after] = await states();
    expect(after!.startTime).toBe("12:00");
    expect(after!.note).toBe("Terrasse");
    await restoreShifts(A.ctx, est, { put: [before], remove: [] });
    expect((await states())[0]).toEqual(before);
    await restoreShifts(A.ctx, est, { put: [after], remove: [] });
    expect((await states())[0]).toEqual(after);
    await deleteShift(A.ctx, s.id);
  });

  it("suppression annulée : shift validé recréé avec le même identifiant et ses heures réelles", async () => {
    const s = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: eva,
      date: MON,
      startTime: "18:00",
      endTime: "23:00",
    });
    await validateShift(A.ctx, s.id, { actualStart: "18:15", actualEnd: "23:00", actualBreakMinutes: "0", meals: "1" });
    const [before] = await states();
    expect(before!.validatedAt).not.toBeNull();
    await deleteShift(A.ctx, s.id);
    expect(await states()).toEqual([]);
    await restoreShifts(A.ctx, est, { put: [before], remove: [] });
    expect(await states()).toEqual([before]);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, s.id), eq(schema.auditLog.action, "shift.undo")));
    expect(audit).toHaveLength(1);
    await deleteShift(A.ctx, s.id);
  });

  it("C02-104 : le nom du valideur envoyé par le navigateur n'est pas cru s'il est étranger au restaurant", async () => {
    const s = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: eva,
      date: MON,
      startTime: "18:00",
      endTime: "23:00",
    });
    await validateShift(A.ctx, s.id, { actualStart: "18:00", actualEnd: "23:00", actualBreakMinutes: "0", meals: "0" });
    const [state] = await states();
    await deleteShift(A.ctx, s.id);
    await restoreShifts(A.ctx, est, { put: [{ ...state, validatedBy: B.ctx.userId }], remove: [] });
    expect((await states())[0]!.validatedBy).toBe(A.ctx.userId);
    // Heures non validées : aucun valideur.
    await restoreShifts(A.ctx, est, { put: [{ ...state, validatedAt: null }], remove: [] });
    expect((await states())[0]!.validatedBy).toBeNull();
    await deleteShift(A.ctx, s.id);
  });

  it("C13-120 : une validation jamais faite n'est ni antidatée, ni mise au nom d'un collègue, ni posée d'avance", async () => {
    const chef = await createUser({
      email: "chef-annuler@exemple.test",
      displayName: "Chef",
      password: randomUUID(),
    });
    await db.insert(schema.memberships).values({ organizationId: A.ctx.organizationId, userId: chef, role: "manager" });
    const s = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: eva,
      date: MON,
      startTime: "18:00",
      endTime: "23:00",
    });
    const [plain] = await states();
    const forged = {
      ...plain,
      validatedAt: "2026-11-24T08:00:00.000Z",
      validatedBy: chef,
      actualStart: "10:00",
      actualEnd: "23:00",
      actualBreakMinutes: 0,
    };
    const start = Date.now();
    await restoreShifts(A.ctx, est, { put: [forged], remove: [] });
    const [seen] = await states();
    expect(seen!.validatedBy).toBe(A.ctx.userId);
    expect(new Date(seen!.validatedAt!).getTime()).toBeGreaterThanOrEqual(start);
    // Vraie validation, heures changées en route : elle devient celle de la personne qui annule.
    await restoreShifts(A.ctx, est, { put: [{ ...plain, validatedAt: null, validatedBy: null }], remove: [] });
    await validateShift({ ...A.ctx, userId: chef }, s.id, { actualStart: "18:00", actualEnd: "23:00" });
    const [real] = await states();
    await deleteShift(A.ctx, s.id);
    await restoreShifts(A.ctx, est, { put: [{ ...real, actualStart: "12:00" }], remove: [] });
    expect((await states())[0]!.validatedBy).toBe(A.ctx.userId);
    await restoreShifts(A.ctx, est, { put: [real], remove: [] });
    expect((await states())[0]).toEqual(real);
    // Suppression groupée, puis « Annuler » : la validation du collègue revient telle quelle.
    await deleteShiftsById(A.ctx, [s.id]);
    await restoreShifts(A.ctx, est, { put: [real], remove: [] });
    expect((await states())[0]).toEqual(real);
    await deleteShift(A.ctx, s.id);
    await expect(
      restoreShifts(A.ctx, est, {
        put: [{ ...forged, id: randomUUID(), date: `${new Date().getFullYear() + 1}-12-15` }],
        remove: [],
      }),
    ).rejects.toThrow(/jour arrivé/);
  });

  it("copie annulée : le shift collé est retiré, l'original reste", async () => {
    const s = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: eva,
      date: MON,
      startTime: "09:00",
      endTime: "14:00",
    });
    await moveShift(A.ctx, s.id, { date: "2026-11-24", copy: true });
    const all = await states();
    const copy = all.find((x) => x.id !== s.id)!;
    expect(copy.date).toBe("2026-11-24");
    await restoreShifts(A.ctx, est, { put: [], remove: [copy.id] });
    expect((await states()).map((x) => x.id)).toEqual([s.id]);
    // Rétablir : la copie revient avec le même identifiant.
    await restoreShifts(A.ctx, est, { put: [copy], remove: [] });
    expect((await states()).map((x) => x.id).sort()).toEqual([s.id, copy.id].sort());
  });

  it("droits, autre établissement, autre restaurant et données invalides refusés", async () => {
    const [x] = await states();
    await expect(restoreShifts(as("viewer"), est, { put: [x], remove: [] })).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    await expect(restoreShifts(B.ctx, estB, { put: [x], remove: [] })).rejects.toThrow(/autre établissement/);
    await expect(restoreShifts(B.ctx, estB, { put: [{ ...x, establishmentId: estB }], remove: [] })).rejects.toThrow();
    await expect(restoreShifts(B.ctx, estB, { put: [], remove: [x!.id] })).rejects.toThrow(/introuvable/i);
    await expect(restoreShifts(A.ctx, est, { put: [{ ...x, startTime: "25:00" }], remove: [] })).rejects.toThrow();
    expect((await states()).length).toBeGreaterThan(0);
  });
});
