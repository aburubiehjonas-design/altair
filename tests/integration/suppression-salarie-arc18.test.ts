import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee, deleteEmployee, employeeDeletionBlockers } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Audit d'architecture ARC-18 (v0.624) : supprimer une fiche salarié emportait en cascade ses primes, ses compteurs et les
 * shifts d'un planning déjà publié. Ces lignes bloquent maintenant la suppression (sortie des effectifs à la place).
 * Une fiche créée par erreur, avec seulement des shifts de brouillon, se supprime toujours. Données fictives.
 */
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const newEmployee = async (firstName: string) =>
  (await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName, birthName: "Fictif" })).id;
const shift = (employeeId: string, date: string) =>
  db.insert(schema.shifts).values({
    organizationId: A.org.id,
    establishmentId: est,
    employeeId,
    team: "Salle",
    date,
    startTime: "10:00",
    endTime: "15:00",
    createdBy: A.ctx.userId!,
  });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Suppression");
  const co = await createCompany(A.ctx, { legalName: "Suppression SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Suppression Paris" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("suppression d'une fiche salarié (ARC-18)", () => {
  it("une prime bloque la suppression", async () => {
    const id = await newEmployee("Prime");
    await db.insert(schema.payrollBonuses).values({
      organizationId: A.org.id,
      establishmentId: est,
      employeeId: id,
      date: "2026-03-02",
      label: "Prime fictive",
      amountGross: "50.00",
      createdBy: A.ctx.userId!,
    });
    expect((await employeeDeletionBlockers(A.ctx, id)).join(" ")).toContain("prime(s) ou retenue(s)");
    await expect(deleteEmployee(A.ctx, id)).rejects.toThrow(/Suppression impossible/);
  });

  it("un shift d'une semaine publiée bloque, un shift de brouillon non", async () => {
    const id = await newEmployee("Planning");
    await shift(id, "2026-03-04");
    expect(await employeeDeletionBlockers(A.ctx, id)).toEqual([]);
    await db.insert(schema.planningWeeks).values({
      organizationId: A.org.id,
      establishmentId: est,
      weekStart: "2026-03-02",
      publishedAt: new Date(),
    });
    expect((await employeeDeletionBlockers(A.ctx, id)).join(" ")).toContain("1 shift(s) d'un planning publié");
  });

  it("une fiche créée par erreur, avec un shift de brouillon, se supprime toujours", async () => {
    const id = await newEmployee("Erreur");
    await shift(id, "2026-04-15");
    await deleteEmployee(A.ctx, id);
    expect(await db.select().from(schema.employees).where(eq(schema.employees.id, id))).toEqual([]);
  });
});
