import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { SpaceError } from "@/lib/services/team/employee-commun";
import {
  employeeAccess,
  grantEmployeeAccess,
  revokeEmployeeAccess,
  setEmployeeAccessParts,
} from "@/lib/services/team/employee-acces";
import { partsFingerprint } from "@/lib/team/access-parts";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360° du 24/12/2026, chantier 07 (Réglages), C07-072 : deux responsables sur l'accès du même salarié.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est = "";
const salarie = async (email: string, parts: string[]) => {
  const { id } = await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Salle",
    firstName: "Lou",
    birthName: "Exemple",
    email,
  });
  await grantEmployeeAccess(A.ctx, id, undefined, parts);
  return id;
};
const parts = async (id: string) => {
  const a = await employeeAccess(A.ctx, id);
  return a.linked && a.active ? a.parts : null;
};
const membership = async (id: string) => {
  const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, id));
  const [m] = await db.select().from(schema.memberships).where(eq(schema.memberships.userId, e!.userId!));
  return m!;
};
/** Tient l'accès, lance le second geste, puis nomme la personne directeur avant de le laisser passer. */
const pendantNomination = async (id: string, second: () => Promise<unknown>) => {
  const m = await membership(id);
  let suite!: Promise<unknown>;
  await db.transaction(async (tx) => {
    await tx.update(schema.memberships).set({ role: "director" }).where(eq(schema.memberships.id, m.id));
    suite = second().then(
      () => "passé",
      (e: unknown) => e,
    );
    await new Promise((r) => setTimeout(r, 300));
  });
  return suite;
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("AccesSalarie");
  const co = await createCompany(A.ctx, { legalName: "Accès SAS", legalForm: "SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Accès Paris" })).id;
});
afterAll(() => pool.end());

describe("Accès d'un salarié réglé par deux responsables (C07-072)", () => {
  it("une fiche restée ouverte ne rend pas un module retiré entre-temps", async () => {
    const id = await salarie("module@test.local", ["planning", "haccp"]);
    const vue = partsFingerprint(await parts(id));
    await setEmployeeAccessParts(A.ctx, id, ["planning"]);
    await expect(setEmployeeAccessParts(A.ctx, id, ["planning", "haccp"], undefined, vue)).rejects.toThrow(/rechargez/);
    expect(await parts(id)).toEqual(["planning"]);
    await setEmployeeAccessParts(A.ctx, id, ["planning", "haccp"], undefined, partsFingerprint(await parts(id)));
    expect(await parts(id)).toEqual(expect.arrayContaining(["planning", "haccp"]));
  });

  it("ni un accès retiré en entier avant la première connexion", async () => {
    const id = await salarie("retire@test.local", ["planning"]);
    const vue = partsFingerprint(await parts(id));
    await revokeEmployeeAccess(A.ctx, id);
    await expect(grantEmployeeAccess(A.ctx, id, undefined, ["planning"], null, vue)).rejects.toThrow(/rechargez/);
    expect(await parts(id)).toBeNull();
  });

  it("la personne nommée directeur au même instant garde son rôle", async () => {
    const id = await salarie("nomme@test.local", ["planning"]);
    expect(await pendantNomination(id, () => setEmployeeAccessParts(A.ctx, id, ["haccp"]))).toBeInstanceOf(SpaceError);
    expect((await membership(id)).role).toBe("director");
    await db
      .update(schema.memberships)
      .set({ role: "staff" })
      .where(eq(schema.memberships.id, (await membership(id)).id));
    expect(await pendantNomination(id, () => revokeEmployeeAccess(A.ctx, id))).toBeInstanceOf(SpaceError);
    expect((await membership(id)).role).toBe("director");
  });
});
