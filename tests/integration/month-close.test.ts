import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift, setAbsence, validateShift } from "@/lib/services/team/planning";
import { createDeduction } from "@/lib/services/team/payroll-deductions";
import { createPayrollBonus } from "@/lib/services/team/payroll-bonuses";
import { addTransport } from "@/lib/services/team/employee-file";
import { closeMonth, closingSnapshot, monthCloseView, monthVariables } from "@/lib/services/finance/month-close";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, eva: string, zoe: string, max: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("FinMois");
  B = await makeTenant("FinMoisAutre");
  const co = await createCompany(A.ctx, { legalName: "Fin de mois SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Fin de mois" })).id;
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
  zoe = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Zoé",
      birthName: "Fictive",
      contract: { kind: "cdi", startDate: "2026-11-16", position: "Commis", weeklyHours: "35", hourlyRateGross: "12" },
    })
  ).id;
  max = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Max",
      birthName: "Fictif",
      contract: {
        kind: "cdd",
        cddReason: "accroissement",
        startDate: "2026-09-01",
        endDate: "2026-11-20",
        position: "Serveur",
        weeklyHours: "35",
        hourlyRateGross: "12",
      },
    })
  ).id;
  // Semaine du 2 novembre : Eva 5 × 8 h validées (40 h), 2 repas ; Max 2 jours prévus seulement ; arrêt maladie de Max le 12.
  for (let i = 0; i < 5; i++) {
    const s = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: eva,
      date: `2026-11-0${2 + i}`,
      startTime: "10:00",
      endTime: "18:30",
      breakMinutes: 30,
    });
    await validateShift(A.ctx, s.id, { meals: i < 2 ? 1 : 0 });
  }
  for (const d of ["2026-11-02", "2026-11-03"])
    await createShift(A.ctx, { establishmentId: est, employeeId: max, date: d, startTime: "10:00", endTime: "17:00" });
  await setAbsence(A.ctx, { employeeId: max, date: "2026-11-12", kind: "maladie" });
  await createDeduction(A.ctx, {
    establishmentId: est,
    employeeId: eva,
    kind: "acompte",
    monthFrom: "2026-11",
    amount: "200",
  });
  await createPayrollBonus(A.ctx, {
    establishmentId: est,
    employeeId: eva,
    date: "2026-11-28",
    label: "Prime de fin d'année",
    amountGross: "150,50",
  });
  await addTransport(A.ctx, eva, { kind: "transports_publics", monthlyAmount: "43,15", startDate: "2026-01-01" });
});
afterAll(async () => {
  await pool.end();
});

describe("RH › Fin de mois", () => {
  it("droits et cloisonnement", async () => {
    await expect(monthCloseView({ ...A.ctx, role: "staff" }, est, "2026-11")).rejects.toThrow(PermissionDeniedError);
    await expect(monthCloseView(B.ctx, est, "2026-11")).rejects.toThrow();
    await expect(monthCloseView(A.ctx, est, "2026-13")).rejects.toThrow(/Mois invalide/);
    // Responsable sans données sensibles : voit les heures, pas les montants, et ne peut pas enregistrer l'envoi.
    const m = await monthCloseView({ ...A.ctx, role: "manager" }, est, "2026-11");
    expect(m.sensitive).toBe(false);
    expect(m.rows.find((r) => r.employeeId === eva)!.values.acompte).toBe("");
    await expect(closeMonth({ ...A.ctx, role: "manager" }, { establishmentId: est, month: "2026-11" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(closeMonth(B.ctx, { establishmentId: est, month: "2026-11" })).rejects.toThrow();
    // RH-007 (audit 13/12) : la comptable lit le mois et ses montants, sans enregistrer l'envoi.
    const acc = await monthCloseView({ ...A.ctx, role: "accountant" }, est, "2026-11");
    expect(acc.sensitive).toBe(true);
    expect(acc.rows.find((r) => r.employeeId === eva)).toBeTruthy();
    await expect(
      closeMonth({ ...A.ctx, role: "accountant" }, { establishmentId: est, month: "2026-11" }),
    ).rejects.toThrow(PermissionDeniedError);
  });

  it("variables de paie : heures, repas, absences, mouvements et montants", async () => {
    const v = await monthCloseView(A.ctx, est, "2026-11");
    const e = v.rows.find((r) => r.employeeId === eva)!.values;
    expect(e).toMatchObject({
      contrat: "CDI 35 h",
      heures: "40,00",
      contratMaj: "",
      sup10: "4,00",
      sup20: "1,00",
      repas: "2",
      acompte: "200,00 €",
      primes: "150,50 € (Prime de fin d'année)",
      mouvement: "",
    });
    expect(e.transport).toContain("43,15 €");
    expect(e.mutuelle).toBe("Non renseignée");
    expect(v.rows.find((r) => r.employeeId === zoe)!.values.mouvement).toBe("Entrée le 16/11");
    const m = v.rows.find((r) => r.employeeId === max)!.values;
    expect(m.mouvement).toBe("Sortie le 20/11");
    expect(m.absences).toBe("Maladie 1 j (le 12/11)");
    expect(v.checks.map((c) => c.key)).toEqual(["planning", "dpae", "arrets", "sorties", "mois-precedent-absent"]);
    expect(v.checks.find((c) => c.key === "dpae")!.detail).toContain("Zoé");
    expect(v.versions).toEqual([]);
    expect(v.changes).toEqual([]);
  });

  it("envoi enregistré en version, corrections montrées ensuite, nouvel envoi = version 2", async () => {
    const v1 = await closeMonth(A.ctx, { establishmentId: est, month: "2026-11", note: "Envoyé par e-mail" });
    expect(v1.version).toBe(1);
    expect(v1.openChecks).toEqual(["Heures non confirmées", "Entrée sans DPAE enregistrée"]);
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "payroll.month.close")));
    expect(audit).toBeTruthy();
    expect((await monthCloseView(A.ctx, est, "2026-11")).changes).toEqual([]);

    // Correction après l'envoi : un shift de plus validé pour Eva, rien n'est bloqué.
    const s = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: eva,
      date: "2026-11-07",
      startTime: "10:00",
      endTime: "14:00",
    });
    await validateShift(A.ctx, s.id, {});
    const after = await monthCloseView(A.ctx, est, "2026-11");
    expect(after.changes.map((c) => `${c.field}:${c.before}>${c.after}`)).toEqual(
      expect.arrayContaining(["heures:40,00>44,00", "sup20:1,00>4,00", "sup50:>1,00"]),
    );

    const v2 = await closeMonth(A.ctx, { establishmentId: est, month: "2026-11" });
    expect(v2.version).toBe(2);
    const fresh = await monthCloseView(A.ctx, est, "2026-11");
    expect(fresh.changes).toEqual([]);
    expect(fresh.versions.map((x) => x.version)).toEqual([2, 1]);
    // La version 1 reste telle qu'envoyée.
    const snap = await closingSnapshot(A.ctx, est, "2026-11", 1);
    expect(snap.snapshot.find((r) => r.employeeId === eva)!.values.heures).toBe("40,00");
    await expect(closingSnapshot({ ...A.ctx, role: "manager" }, est, "2026-11", 1)).rejects.toThrow(
      PermissionDeniedError,
    );
  });

  it("mois suivant : comparé à novembre tel qu'envoyé (lot 3, paie sans oubli)", async () => {
    const d = await monthCloseView(A.ctx, est, "2026-12");
    const keys = d.checks.map((c) => c.key);
    expect(keys).not.toContain("mois-precedent-absent");
    const gone = d.checks.find((c) => c.key === "salarie-disparu");
    // Max est sorti le 20/11 : il n'est pas signalé ; les autres, sans ligne en décembre, le sont.
    if (gone) expect(gone.detail).not.toContain("Max");
  });

  it("mois sans rien : envoi refusé avec un message clair", async () => {
    expect(await monthVariables(A.ctx, est, "2025-03")).toEqual([]);
    await expect(closeMonth(A.ctx, { establishmentId: est, month: "2025-03" })).rejects.toThrow(/rien à envoyer/);
  });
});
