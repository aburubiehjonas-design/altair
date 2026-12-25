/**
 * Audit RH approfondi du 19/12 (RHA-P0-2, v0.630) : sans le pack Finance, RH › Fin de mois verrouille un mois terminé.
 * Exemple de l'audit : janvier payé 18 €/h (7 h × 18 × 1,10 = 138,60 €) ne doit plus pouvoir passer à 25 €/h une fois verrouillé.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { correctContract } from "@/lib/services/team/team-contrats";
import { createEmployee } from "@/lib/services/team/team";
import { deleteEmployee } from "@/lib/services/team/team-depart";
import { createShift } from "@/lib/services/team/planning";
import { validateShift } from "@/lib/services/team/planning-validation";
import { savePayrollParameters, deletePayrollParameterVersion } from "@/lib/services/team/payroll-cost";
import { lockRhMonth, rhMonthLock, unlockRhMonth } from "@/lib/services/team/rh-lock";
import { closePeriod } from "@/lib/services/finance/period-close";
import type { AccessContext } from "@/lib/auth/permissions";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const TODAY = "2026-12-19";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Verrou RH");
  const co = await createCompany(A.ctx, { legalName: "Verrou RH SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Resto V" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("verrou du mois RH", () => {
  it("janvier verrouillé : contrat, shift et paramètres de paie refusés ; déverrouillé avec motif : de nouveau possible", async () => {
    const e = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Jeanne",
      birthName: "Fictive",
      contract: { kind: "cdi", position: "Serveur", weeklyHours: "35", hourlyRateGross: "18", startDate: "2026-01-01" },
    } as never);
    const s = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: e.id,
      team: "Salle",
      date: "2026-01-05",
      startTime: "10:00",
      endTime: "17:00",
      breakMinutes: 0,
    });
    await validateShift(A.ctx, s.id, {});
    await savePayrollParameters(A.ctx, { establishmentId: est, effectiveFrom: "2026-01-01", employerChargePct: "30" });

    // Mois pas terminé : refus. Manager (sans données sensibles) : refus.
    await expect(lockRhMonth(A.ctx, { establishmentId: est, month: "2026-12", today: TODAY })).rejects.toThrow(
      /terminé/,
    );
    await expect(
      lockRhMonth(as("manager"), { establishmentId: est, month: "2026-01", today: TODAY }),
    ).rejects.toThrow();

    await lockRhMonth(as("rh"), { establishmentId: est, month: "2026-01", today: TODAY });
    expect((await rhMonthLock(A.ctx, est, "2026-01"))?.fromRh).toBe(true);
    await expect(lockRhMonth(A.ctx, { establishmentId: est, month: "2026-01", today: TODAY })).rejects.toThrow(
      /déjà verrouillé/,
    );

    const [c] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, e.id));
    const correct = () =>
      correctContract(A.ctx, c!.id, {
        kind: "cdi",
        position: "Serveur",
        weeklyHours: "35",
        hourlyRateGross: "25",
        startDate: "2026-01-01",
        reason: "taux corrigé",
      } as never);
    await expect(correct()).rejects.toThrow(/verrouillez|clôturé/);
    await expect(
      createShift(A.ctx, {
        establishmentId: est,
        employeeId: e.id,
        team: "Salle",
        date: "2026-01-06",
        startTime: "10:00",
        endTime: "12:00",
        breakMinutes: 0,
      }),
    ).rejects.toThrow(/clôturé/);
    await expect(
      savePayrollParameters(A.ctx, { establishmentId: est, effectiveFrom: "2026-01-01", employerChargePct: "45" }),
    ).rejects.toThrow(/clôturé/);
    const [v] = await db
      .select()
      .from(schema.payrollParameters)
      .where(eq(schema.payrollParameters.establishmentId, est));
    await expect(deletePayrollParameterVersion(A.ctx, { id: v!.id, reason: "erreur" })).rejects.toThrow(/clôturé/);
    // Une version à partir de février reste possible : elle ne touche pas janvier.
    await savePayrollParameters(A.ctx, { establishmentId: est, effectiveFrom: "2026-02-01", employerChargePct: "42" });

    await expect(unlockRhMonth(A.ctx, { establishmentId: est, month: "2026-01", reason: "x" })).rejects.toThrow(
      /motif/,
    );
    await unlockRhMonth(A.ctx, { establishmentId: est, month: "2026-01", reason: "erreur de taux signalée" });
    expect(await rhMonthLock(A.ctx, est, "2026-01")).toBeNull();
    await correct();
  });

  it("un mois clôturé dans Finance ne se déverrouille pas depuis RH sans le droit Finance", async () => {
    await closePeriod(A.ctx, { establishmentId: est, month: "2026-03", today: TODAY });
    expect((await rhMonthLock(A.ctx, est, "2026-03"))?.fromRh).toBe(false);
    await expect(
      unlockRhMonth(as("rh"), { establishmentId: est, month: "2026-03", reason: "motif assez long" }),
    ).rejects.toThrow(/Finance/);
  });

  it("une fiche avec un shift validé ne se supprime plus", async () => {
    const e = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Paul",
      birthName: "Fictif",
    } as never);
    const s = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: e.id,
      team: "Salle",
      date: "2026-11-03",
      startTime: "10:00",
      endTime: "14:00",
      breakMinutes: 0,
    });
    await validateShift(A.ctx, s.id, {});
    await expect(deleteEmployee(A.ctx, e.id)).rejects.toThrow(/shifts? validé/);
  });
});
