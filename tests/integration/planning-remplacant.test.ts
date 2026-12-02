import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createEmployee } from "@/lib/services/team";
import { PlanningError, assignReplacement, createShift, findReplacements, getWeek, setAbsence, shiftVersion, updateShift } from "@/lib/services/planning";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// MET-006 « Trouver un remplaçant » et MET-007 modifications simultanées. Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, ana: string, ben: string, cleo: string, dan: string, eva: string, fred: string;
const MON = "2027-02-01", TUE = "2027-02-02";
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const emp = async (firstName: string, team: string, startDate = "2026-01-01", weeklyHours = "35") =>
  (await createEmployee(A.ctx, { establishmentId: est, team, firstName, birthName: "Fictif", contract: { kind: "cdi", startDate, position: "Serveur", weeklyHours, hourlyRateGross: "13" } })).id;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Remplacement");
  const co = await createCompany(A.ctx, { legalName: "Remplacement SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Remplacement Paris" })).id;
  ana = await emp("Ana", "Salle");
  ben = await emp("Ben", "Salle");
  cleo = await emp("Cléo", "Salle");
  dan = await emp("Dan", "Salle", "2026-01-01", "20");
  eva = await emp("Eva", "Cuisine");
  fred = await emp("Fred", "Salle", "2027-03-01");
});
afterAll(async () => { await pool.end(); });

describe("Trouver un remplaçant (MET-006)", () => {
  let shift: string;
  it("propose seulement les salariés compatibles, du moins chargé au plus chargé", async () => {
    shift = (await createShift(A.ctx, { establishmentId: est, employeeId: ana, date: TUE, startTime: "09:00", endTime: "15:00", breakMinutes: 30 })).id;
    await setAbsence(A.ctx, { employeeId: ana, date: TUE, kind: "maladie" });
    await setAbsence(A.ctx, { employeeId: cleo, date: TUE, kind: "conge_paye" });
    // Dan finit à 01:00 la nuit précédente : 8 h de repos seulement avant 09:00, il est écarté.
    await createShift(A.ctx, { establishmentId: est, employeeId: dan, date: MON, startTime: "18:00", endTime: "01:00" });
    // Ben a déjà 30 h dans la semaine : il passe après un salarié moins chargé s'il y en avait un.
    for (const d of ["2027-02-03", "2027-02-04", "2027-02-05", "2027-02-06", "2027-02-07"]) await createShift(A.ctx, { establishmentId: est, employeeId: ben, date: d, startTime: "10:00", endTime: "16:00" });
    const { candidates } = await findReplacements(A.ctx, shift);
    const ids = candidates.map((c) => c.employeeId);
    expect(ids).not.toContain(ana);  // titulaire
    expect(ids).not.toContain(cleo); // absente
    expect(ids).not.toContain(dan);  // repos de 11 h
    expect(ids).not.toContain(eva);  // autre équipe
    expect(ids).not.toContain(fred); // pas encore sous contrat
    expect(ids).toEqual([ben]);
    // 30 h + 5 h 30 = 35 h 30, un jour de repos seulement : avertissement, pas exclusion.
    expect(candidates[0]!.minutesAfter).toBe(30 * 60 + 330);
    expect(candidates[0]!.warnings.join(" ")).toMatch(/jour de repos/);
  });

  it("affecte le remplaçant choisi, refuse un salarié non proposé ou un rôle sans droit", async () => {
    await expect(assignReplacement(A.ctx, shift, dan, null)).rejects.toThrow(PlanningError);
    await expect(findReplacements(as("chef"), shift)).rejects.toThrow(PermissionDeniedError);
    const row = await assignReplacement(A.ctx, shift, ben, null);
    expect(row.employeeId).toBe(ben);
    expect(row.startTime).toBe("09:00");
    const w = await getWeek(A.ctx, est, TUE);
    expect(w.rows.find((r) => r.employee.id === ben)!.shifts.some((s) => s.id === shift)).toBe(true);
  });
});

describe("Modifications simultanées du planning (MET-007)", () => {
  it("refuse d'écraser un shift modifié entre-temps", async () => {
    const s = await createShift(A.ctx, { establishmentId: est, team: "Salle", date: "2027-02-04", startTime: "18:00", endTime: "23:00" });
    const read = shiftVersion(s);
    expect(read).toBe("none");
    const input = { establishmentId: est, team: "Salle", date: "2027-02-04", startTime: "18:00", endTime: "23:30" };
    // Premier responsable : enregistre avec la version lue.
    const first = await updateShift(A.ctx, s.id, input, undefined, read);
    // Second responsable : avait ouvert le même shift avant, son enregistrement est refusé.
    await expect(updateShift(A.ctx, s.id, { ...input, endTime: "22:00" }, undefined, read)).rejects.toThrow(/modifié entre-temps/);
    // Après rechargement (nouvelle version), il passe.
    const again = await updateShift(A.ctx, s.id, { ...input, endTime: "22:00" }, undefined, shiftVersion(first));
    expect(again.endTime).toBe("22:00");
    // Le remplaçant suit la même garde.
    await expect(assignReplacement(A.ctx, s.id, dan, shiftVersion(first))).rejects.toThrow(/modifié entre-temps/);
  });
});
