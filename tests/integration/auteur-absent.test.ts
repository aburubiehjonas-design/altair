import { afterAll, beforeAll, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { inviteMember } from "@/lib/services/account/members-invitations";
import { createEmployee } from "@/lib/services/team/team";
import { tellUndelivered } from "@/lib/services/core/mail-retours";
import { authorOrTeam } from "@/lib/services/core/notification-reglages";
import { doneOnDevice } from "@/lib/services/core/feedback";
import { pushTag } from "@/lib/notify/priority";
import { todayParis } from "@/lib/services/team/planning-commun";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Audit 360°, chantier 16, C16-269 à C16-271 : l'auteur est en congé ou parti, un collègue l'apprend. Données fictives. */
const N = schema.notifications,
  M = schema.memberships;
let A: Awaited<ReturnType<typeof makeTenant>>, max: string, est: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Absent");
  const co = await createCompany(A.ctx, { legalName: "Absent SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Quai" })).id;
  max = await createUser({ email: "max@test.local", displayName: "Max", password: "MotDePasseTest-123" });
  await db.insert(M).values({ userId: max, organizationId: A.org.id, role: "director", allEstablishments: true });
  const { id } = await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Salle",
    firstName: "Max",
    birthName: "Fictif",
    lastName: "Fictif",
  });
  await db.update(schema.employees).set({ userId: max }).where(eq(schema.employees.id, id));
  await db.insert(schema.planningAbsences).values({
    organizationId: A.org.id,
    employeeId: id,
    date: todayParis(),
    kind: "conge_paye",
    createdBy: A.userId,
  });
});
afterAll(async () => {
  await pool.end();
});

it("suite d'un geste : l'auteur seul ; en congé ou parti, toute l'équipe", async () => {
  const qui = (author: string | string[] | null, team: string[]) => authorOrTeam(db, A.org.id, author, team);
  expect(await qui(A.userId, [A.userId, max])).toEqual([A.userId]);
  expect(await qui(max, [A.userId, max])).toEqual([A.userId, max]);
  expect(await qui([max, A.userId], [A.userId, max, "autre"])).toEqual([A.userId, max]);
  expect(await qui("parti", [A.userId, max])).toEqual([A.userId, max]);
  expect(await qui(null, [A.userId])).toEqual([A.userId]);
  // Seul à pouvoir agir : prévenu même en congé.
  expect(await qui(max, [max])).toEqual([max]);
});

it("invitation refusée, celui qui a invité est parti : les autres responsables l'apprennent", async () => {
  const ctx = { userId: max, organizationId: A.org.id, role: "admin" as const, establishmentIds: null };
  await db.update(M).set({ role: "admin" }).where(eq(M.userId, max));
  await inviteMember(ctx, { email: "noe@test.local", name: "Noé", role: "manager", allEstablishments: true });
  await db.delete(M).where(eq(M.userId, max));
  const mail = { id: crypto.randomUUID(), org: A.org.id, to: "noe@test.local", request: null, kind: "invitation" };
  await db.transaction((tx) => tellUndelivered(tx, mail, "Refusé."));
  const dits = await db.select().from(N).where(eq(N.kind, "invitation_non_remise"));
  expect(dits.map((n) => [n.userId, n.title])).toEqual([[A.userId, "Invitation non remise à Noé"]]);
  await db.insert(M).values({ userId: max, organizationId: A.org.id, role: "director", allEstablishments: true });
});

it("droit retiré : l'alerte quitte aussi l'écran verrouillé, par son identifiant ou par son étiquette", async () => {
  await db.delete(N);
  const rows = await db
    .insert(N)
    .values([
      { organizationId: A.org.id, userId: max, kind: "acompte_demande", title: "Acompte de Zoé", href: "/rh/acomptes" },
      { organizationId: A.org.id, userId: max, kind: "planning", title: "Votre planning", href: "/mon-planning" },
    ])
    .returning();
  const [acompte, planning] = rows as [(typeof rows)[0], (typeof rows)[0]];
  const tag = (n: (typeof rows)[0]) => pushTag("", n.title, n.href, n.body, n.kind);
  const shown = [acompte.id, planning.id, tag(acompte), tag(planning)];
  expect(await doneOnDevice(max, shown)).toEqual([]);
  await db
    .update(M)
    .set({ role: "staff" })
    .where(and(eq(M.userId, max), eq(M.organizationId, A.org.id)));
  expect(await doneOnDevice(max, shown)).toEqual([acompte.id, tag(acompte)]);
  // Société quittée : plus rien n'en reste affiché.
  await db.delete(M).where(eq(M.userId, max));
  expect((await doneOnDevice(max, shown)).sort()).toEqual([...shown].sort());
});
