/** Audit RH approfondi du 19/12, lot 2 (v0.631) : prêt d'un salarié entre restaurants de la même société. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { getWeek } from "@/lib/services/team/planning-semaine";

let A: Awaited<ReturnType<typeof makeTenant>>;
let a1: string, a2: string, b1: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Prêt");
  const co = await createCompany(A.ctx, { legalName: "Société A" });
  const other = await createCompany(A.ctx, { legalName: "Société B" });
  a1 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Resto A1" })).id;
  a2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Resto A2" })).id;
  b1 = (await createEstablishment(A.ctx, { companyId: other.id, name: "Resto B1" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("prêt de salarié", () => {
  it("même société : proposé, planifié, compté dans l'autre restaurant ; autre société : refusé", async () => {
    const e = await createEmployee(A.ctx, {
      establishmentId: a1,
      team: "Cuisine",
      firstName: "Omar",
      birthName: "Fictif",
      contract: {
        kind: "cdi",
        position: "Commis de cuisine",
        weeklyHours: "35",
        hourlyRateGross: "13",
        startDate: "2026-01-01",
      },
    } as never);
    const before = await getWeek(A.ctx, a2, "2027-01-11");
    expect(before.loanable.map((x) => x.id)).toContain(e.id);
    expect(before.loanable.find((x) => x.id === e.id)?.establishmentName).toBe("Resto A1");
    await createShift(A.ctx, {
      establishmentId: a2,
      employeeId: e.id,
      team: "Cuisine",
      date: "2027-01-12",
      startTime: "10:00",
      endTime: "15:00",
      breakMinutes: 0,
    });
    const after = await getWeek(A.ctx, a2, "2027-01-11");
    expect(after.rows.some((r) => r.employee.id === e.id && r.minutes === 300)).toBe(true);
    expect(after.loanable.map((x) => x.id)).not.toContain(e.id);
    expect((await getWeek(A.ctx, b1, "2027-01-11")).loanable.map((x) => x.id)).not.toContain(e.id);
    await expect(
      createShift(A.ctx, {
        establishmentId: b1,
        employeeId: e.id,
        team: "Cuisine",
        date: "2027-01-13",
        startTime: "10:00",
        endTime: "15:00",
        breakMinutes: 0,
      }),
    ).rejects.toThrow(/autre société/);
  });

  it("titre de travail expiré : alerte rouge sur le planning", async () => {
    const e = await createEmployee(A.ctx, {
      establishmentId: a1,
      team: "Salle",
      firstName: "Ana",
      birthName: "Fictive",
      workPermits: [{ type: "carte_sejour_temporaire", number: "X1", validFrom: "2025-01-01", expiry: "2026-06-30" }],
      contract: { kind: "cdi", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13", startDate: "2025-01-01" },
    } as never);
    await createShift(A.ctx, {
      establishmentId: a1,
      employeeId: e.id,
      team: "Salle",
      date: "2027-01-12",
      startTime: "10:00",
      endTime: "15:00",
      breakMinutes: 0,
    });
    const w = await getWeek(A.ctx, a1, "2027-01-11");
    expect(w.alerts.some((x) => x.employeeId === e.id && x.rule === "titre_travail" && x.level === "danger")).toBe(
      true,
    );
  });
});

describe("registre du personnel par établissement (mutation)", () => {
  it("muté de A1 vers A2 le 01/06/2026 : sorti la veille à A1, entré le 01/06 à A2", async () => {
    const { db, schema } = await import("@/lib/db/pool");
    const { eq } = await import("drizzle-orm");
    const { writeAudit } = await import("@/lib/services/core/audit");
    const { personnelRegister } = await import("@/lib/services/team/team-lecture");
    const e = await createEmployee(A.ctx, {
      establishmentId: a1,
      team: "Salle",
      firstName: "Lina",
      birthName: "Mutee",
      contract: { kind: "cdi", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13", startDate: "2026-01-05" },
    } as never);
    // Même écriture que transferEmployee (même compte) : rattachement changé et mutation au journal.
    await db.transaction(async (tx) => {
      await tx.update(schema.employees).set({ establishmentId: a2 }).where(eq(schema.employees.id, e.id));
      await writeAudit(tx, {
        organizationId: A.org.id,
        userId: A.userId,
        action: "employee.transfer",
        entityType: "employee",
        entityId: e.id,
        establishmentId: a2,
        before: { establishmentId: a1 },
        after: { establishmentId: a2, date: "2026-06-01" },
      });
    });
    const r1 = (await personnelRegister(A.ctx, [a1])).filter((r) => r.e.id === e.id);
    expect(r1.map((r) => [r.entryDate, r.lastEndDate, r.transfer])).toEqual([["2026-01-05", "2026-05-31", "depart"]]);
    const r2 = (await personnelRegister(A.ctx, [a2])).filter((r) => r.e.id === e.id);
    expect(r2.map((r) => [r.entryDate, r.lastEndDate, r.transfer, r.establishmentName])).toEqual([
      ["2026-06-01", null, "arrivee", "Resto A2"],
    ]);
  });
});
