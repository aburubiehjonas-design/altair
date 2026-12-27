import { afterAll, beforeAll, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { internshipHostWarnings } from "@/lib/services/team/internships";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

// Stagiaires comptés dans toute la société, une seule fois chacun, sans sortir de l'organisation (C02-256). Données fictives.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let paris: string, lyon: string, other: string;
const intern = async (T: typeof A, establishmentId: string, firstName: string) =>
  (
    await createEmployee(T.ctx, {
      establishmentId,
      team: "Salle",
      firstName,
      birthName: "Stagiaire",
      contract: {
        kind: "stage",
        position: "Serveur",
        weeklyHours: "35",
        startDate: "2026-04-01",
        endDate: "2026-05-15",
        internTutor: "Paul Martin",
      },
    })
  ).id;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Stages");
  B = await makeTenant("Ailleurs");
  const site = async (T: typeof A, companyId: string, name: string) =>
    (await createEstablishment(T.ctx, { companyId, name })).id;
  const co = await createCompany(A.ctx, { legalName: "Stages SAS" });
  paris = await site(A, co.id, "Stages Paris");
  lyon = await site(A, co.id, "Stages Lyon");
  other = await site(B, (await createCompany(B.ctx, { legalName: "Ailleurs SAS" })).id, "Ailleurs");
});
afterAll(async () => {
  await pool.end();
});

it("compte les stagiaires de tous les établissements de la société", async () => {
  const employeeId = await intern(A, paris, "Lina");
  await intern(A, paris, "Marc");
  await intern(A, lyon, "Zoé");
  await intern(B, other, "Hugo");
  const mine = {
    employeeId,
    establishmentId: paris,
    startDate: "2026-04-01",
    endDate: "2026-05-15",
    position: "Serveur",
    tutor: "Paul Martin",
  };
  expect(await internshipHostWarnings(A.ctx, mine, "2026-04-10")).toEqual([]);
  await intern(A, lyon, "Nina");
  const found = await internshipHostWarnings({ ...A.ctx, establishmentIds: [paris] }, mine, "2026-04-10");
  expect(found).toEqual([
    expect.stringMatching(/^4 stagiaires en même temps dans la société/),
    expect.stringMatching(/^Paul Martin suit 4 stagiaires/),
  ]);
  await expect(internshipHostWarnings({ ...A.ctx, establishmentIds: [lyon] }, mine, "2026-04-10")).rejects.toThrow(
    PermissionDeniedError,
  );
  await expect(
    internshipHostWarnings({ ...A.ctx, role: "manager", permissions: new Set(["team.view"]) }, mine, "2026-04-10"),
  ).rejects.toThrow(PermissionDeniedError);
});
