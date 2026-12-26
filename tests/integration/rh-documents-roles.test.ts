/**
 * Audit RH v0.610 (RHA-P0-1, v0.611.5) : bulletins, pièces d'identité, contrats et DPAE ne sont lus que par les rôles qui ont
 * team.sensitive (direction, RH, comptable). Chef, manager et contrôleur ne les voient ni ne les ouvrent, et ne lisent pas la RQTH.
 * Un manager peut toujours ranger un contrat ou une DPAE (dépôt), sans pouvoir le relire.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { getEmployee } from "@/lib/services/team/team-lecture";
import { listEmployeeFiles, readEmployeeFile, uploadEmployeeFile } from "@/lib/services/team/employee-fichiers";
import type { AccessContext } from "@/lib/auth/permissions";
import { testPng } from "../fixtures/png";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Docs RH");
  const co = await createCompany(A.ctx, { legalName: "Docs RH SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Resto D" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("documents RH sensibles par rôle", () => {
  it("chef, manager et contrôleur ne lisent ni bulletin, ni pièce d'identité, ni RQTH", async () => {
    const e = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Rita",
      birthName: "Fictive",
      disability: true,
      reinforcedMedical: true,
      contract: { kind: "cdi", position: "Serveur", weeklyHours: "35", hourlyRateGross: "14", startDate: "2026-03-01" },
    } as never);
    const payslip = await uploadEmployeeFile(A.ctx, e.id, {
      category: "bulletin",
      period: "2026-03",
      fileName: "b.png",
      bytes: testPng(),
    });
    const idDoc = await uploadEmployeeFile(A.ctx, e.id, {
      category: "identite",
      fileName: "id.png",
      bytes: testPng(1),
    });
    const other = await uploadEmployeeFile(A.ctx, e.id, {
      category: "attestation",
      fileName: "a.png",
      bytes: testPng(2),
    });

    for (const role of ["chef", "manager", "controller"] as const) {
      const ctx = as(role);
      await expect(readEmployeeFile(ctx, payslip)).rejects.toThrow();
      await expect(readEmployeeFile(ctx, idDoc)).rejects.toThrow();
      expect((await readEmployeeFile(ctx, other)).fileName).toBe("a.png");
      const ids = (await listEmployeeFiles(ctx, e.id)).map((f) => f.id);
      expect(ids).toEqual([other]);
      const g = await getEmployee(ctx, e.id);
      expect(g?.employee.disability).toBe(false);
      expect(g?.employee.reinforcedMedical).toBe(false);
    }
    for (const role of ["owner", "rh", "accountant"] as const) {
      const ctx = as(role);
      expect((await readEmployeeFile(ctx, payslip)).fileName).toBe("b.png");
      expect((await listEmployeeFiles(ctx, e.id)).length).toBe(3);
      expect((await getEmployee(ctx, e.id))?.employee.disability).toBe(true);
    }
  });

  it("un manager range un contrat sans pouvoir le relire ; la santé reste refusée au dépôt", async () => {
    const e = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Léo",
      birthName: "Fictif",
    } as never);
    const m = as("manager");
    const id = await uploadEmployeeFile(m, e.id, { category: "contrat", fileName: "c.png", bytes: testPng(3) });
    await expect(readEmployeeFile(m, id)).rejects.toThrow();
    expect((await readEmployeeFile(A.ctx, id)).fileName).toBe("c.png");
    await expect(
      uploadEmployeeFile(m, e.id, { category: "sante", fileName: "s.png", bytes: testPng(4) }),
    ).rejects.toThrow(/santé/);
  });
});
