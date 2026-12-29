/** Une personne, deux fiches dans la même organisation (deux restaurants, tour 98). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { setEmployeeArchived } from "@/lib/services/team/team-depart";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { loadAccessContext } from "@/lib/services/core/access";
import { myEmployee } from "@/lib/services/team/my-employee";
import { myMonthHours } from "@/lib/services/team/my-counters";
import { myTransport } from "@/lib/services/team/transport-salarie";
import { mySignatureOnFile } from "@/lib/services/team/planning-signatures-salarie";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, nord: string, sud: string, zoe: AccessContext;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Deux");
  const co = await createCompany(A.ctx, { legalName: "Deux SAS" });
  const fiches: string[] = [];
  for (const name of ["Nord", "Sud"]) {
    const establishmentId = (await createEstablishment(A.ctx, { companyId: co.id, name })).id;
    fiches.push(
      (
        await createEmployee(A.ctx, {
          establishmentId,
          team: "Salle",
          firstName: "Zoé",
          birthName: "Exemple",
          email: "zoe@exemple.test",
        })
      ).id,
    );
  }
  [nord, sud] = fiches as [string, string];
  await grantEmployeeAccess(A.ctx, nord);
  const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, nord));
  zoe = (await loadAccessContext(e!.userId!, A.org.id))!;
});
afterAll(async () => {
  await pool.end();
});

describe("deux fiches pour la même personne", () => {
  it("ouvrir l'accès sur la seconde est refusé : la personne garde le planning de la première", async () => {
    await expect(grantEmployeeAccess(A.ctx, sud)).rejects.toThrow(/déjà l'espace d'une autre fiche \(Nord\)/);
    expect((await myEmployee(zoe))!.id).toBe(nord);
    // La première fiche se réenregistre sans refus.
    await grantEmployeeAccess(A.ctx, nord);
  });

  it("compte déjà relié aux deux : Mon espace ouvre la fiche du restaurant autorisé, sur chaque page", async () => {
    await db.update(schema.employees).set({ userId: zoe.userId }).where(eq(schema.employees.id, sud));
    expect((await myEmployee(zoe))!.id).toBe(nord);
    expect(await myMonthHours(zoe, "2026-12")).not.toBeNull();
    await expect(myTransport(zoe, "2026-12-27")).resolves.toBeTruthy();
    await expect(mySignatureOnFile(zoe)).resolves.toBeNull();
    await db.update(schema.employees).set({ userId: null }).where(eq(schema.employees.id, sud));
  });

  it("première fiche sortie des effectifs : l'accès s'ouvre sur la seconde", async () => {
    await setEmployeeArchived(A.ctx, nord, true);
    await grantEmployeeAccess(A.ctx, sud);
    const ctx = (await loadAccessContext(zoe.userId, A.org.id))!;
    expect((await myEmployee(ctx))!.id).toBe(sud);
    expect(await myMonthHours(ctx, "2026-12")).not.toBeNull();
  });
});
