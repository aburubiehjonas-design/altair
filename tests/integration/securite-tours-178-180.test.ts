/** Audit 360°, chantier 06, tours 178 à 180 : l'équipement de protection suit le salarié qui change de restaurant. Données fictives. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { and, eq, like } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { handoversDue, workGear } from "@/lib/services/administratif/administratif-remises";
import { gearToReturn, markGearReturned } from "@/lib/services/administratif/administratif-rendus";
import { runSafetyReminders } from "@/lib/services/administratif/administratif-securite";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { createEmployee } from "@/lib/services/team/team";
import { moveEmployee } from "@/lib/services/team/employee-move";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const now = new Date();
const day = (n: number) => todayParis(new Date(now.getTime() + n * 86_400_000));
const T = day(0);
let A: Awaited<ReturnType<typeof makeTenant>>, quai: string, gare: string, noa: string, shoes: string;
const give = (establishmentId: string, topic: string, performedOn: string, nextDueOn: string) =>
  addRegisterEntry(A.ctx, { establishmentId, kind: "epi", topic, employeeId: noa, performedOn, nextDueOn }, T);
const due = async (id: string) => (await handoversDue(A.ctx.organizationId, id, T, db)).gear;
const only = (id: string): AccessContext => ({ ...A.ctx, role: "manager", establishmentIds: [id] });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Mutation");
  const co = await createCompany(A.ctx, { legalName: "Mutation SAS" });
  const place = async (name: string) => (await createEstablishment(A.ctx, { companyId: co.id, name })).id;
  quai = await place("Bistrot du Quai");
  gare = await place("Bistrot de la Gare");
  noa = (
    await createEmployee(A.ctx, {
      establishmentId: quai,
      team: "Cuisine",
      firstName: "Noa",
      birthName: "Fictif",
      lastName: "Fictif",
    })
  ).id;
  shoes = (await give(quai, "chaussures", day(-370), day(-5))).id;
});
afterAll(async () => {
  await pool.end();
});

it("C06-379 : le remplacement est rappelé là où travaille le salarié, et plus à l'ancien restaurant", async () => {
  expect([await due(quai), await due(gare)]).toEqual([[day(-5)], []]);
  await db.transaction(async (tx) => {
    await tx.update(schema.employees).set({ establishmentId: gare }).where(eq(schema.employees.id, noa));
    await moveEmployee(tx, A.ctx, { id: noa, userId: null, establishmentId: quai }, gare, T);
  });
  expect([await due(quai), await due(gare)]).toEqual([[], [day(-5)]]);
  // Le nouveau restaurant n'a encore rien d'autre au registre : la cloche le regarde quand même.
  await runSafetyReminders(now, 11);
  const N = schema.notifications;
  const told = await db
    .select({ title: N.title })
    .from(N)
    .where(and(eq(N.kind, "securite_a_jour"), like(N.body, "%équipement de protection%")));
  expect(told.length).toBeGreaterThan(0);
  expect(told.every((n) => n.title.startsWith("Bistrot de la Gare"))).toBe(true);
});

it("la ligne reste au registre du premier restaurant et se lit dans le second", async () => {
  const [old] = await workGear(only(quai), quai, T);
  expect(old).toMatchObject({ id: shoes, movedTo: "Bistrot de la Gare", notedAt: null });
  const [here] = await workGear(only(gare), gare, T);
  expect(here).toMatchObject({ id: shoes, movedTo: null, notedAt: "Bistrot du Quai", employeeName: "Noa Fictif" });
});

it("remplacées au nouveau restaurant : plus rien n'est rappelé", async () => {
  await give(gare, "chaussures", T, day(300));
  expect([await due(quai), await due(gare)]).toEqual([[], []]);
});

it("le nouveau restaurant note le retour sans accès à l'ancien ; un troisième ne peut pas", async () => {
  expect(await gearToReturn(only(gare), noa)).toMatchObject({ establishmentId: gare });
  expect(await gearToReturn(only(quai), noa)).toMatchObject({ establishmentId: quai });
  const other = "00000000-0000-4000-8000-000000000000";
  expect(await gearToReturn(only(other), noa)).toBeNull();
  await expect(markGearReturned(only(other), shoes, T, T)).rejects.toThrow();
  await markGearReturned(only(gare), shoes, T, T);
  expect((await workGear(A.ctx, quai, T))[0]!.returnedOn).toBe(T);
});
