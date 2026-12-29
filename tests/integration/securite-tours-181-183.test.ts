/** Audit 360°, chantier 06, tours 181 à 183 : mutation après un accident, numéro changé, membre retiré. Données fictives. */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { removeMember } from "@/lib/services/account/members";
import { saveContact } from "@/lib/services/administratif/administratif-annuaire";
import { stopsToDeclare } from "@/lib/services/administratif/administratif-declaration";
import { runSafetyReminders } from "@/lib/services/administratif/administratif-securite";
import { accidentSince } from "@/lib/services/compliance/compliance-duerp";
import { saveEquipmentDetails } from "@/lib/services/compliance/maintenance";
import { whoToCall } from "@/lib/services/compliance/maintenance-contacts";
import { getIssue, issuesTakenBy } from "@/lib/services/compliance/maintenance-lecture";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { setIssueStatus } from "@/lib/services/compliance/maintenance-etat";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { moveEmployee } from "@/lib/services/team/employee-move";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { createEmployee } from "@/lib/services/team/team";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));
const now = new Date();
const day = (n: number) => todayParis(new Date(now.getTime() + n * 86_400_000));
const T = day(0);
let A: Awaited<ReturnType<typeof makeTenant>>, quai: string, gare: string, issue: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Vies");
  const co = await createCompany(A.ctx, { legalName: "Vies SAS" });
  const place = async (name: string) => (await createEstablishment(A.ctx, { companyId: co.id, name })).id;
  quai = await place("Bistrot du Quai");
  gare = await place("Bistrot de la Gare");
  const oven = await saveEquipment(A.ctx, null, {
    establishmentId: quai,
    name: "Four",
    kind: "four",
    tempTracked: false,
  });
  await saveEquipmentDetails(A.ctx, oven.id, { servicePartner: "Chaud Fictif", servicePhone: "01 00 00 00 01" });
  issue = (await reportIssue(A.ctx, { equipmentId: oven.id, title: "Porte cassée", severity: "genant" }, null)).id;
});
afterAll(async () => {
  await pool.end();
});

it("C06-380 : l'accident reste au restaurant où il a eu lieu, même si le salarié en change ensuite", async () => {
  const noa = (
    await createEmployee(A.ctx, {
      establishmentId: quai,
      team: "Cuisine",
      firstName: "Noa",
      birthName: "Fictif",
      lastName: "Fictif",
    })
  ).id;
  await setAbsence(A.ctx, { employeeId: noa, date: day(-1), kind: "accident_travail" });
  const org = A.ctx.organizationId;
  const count = async () => [
    (await stopsToDeclare(org, quai, now, T, db)).length,
    (await stopsToDeclare(org, gare, now, T, db)).length,
  ];
  expect(await count()).toEqual([1, 0]);
  await db.transaction(async (tx) => {
    await tx.update(schema.employees).set({ establishmentId: gare }).where(eq(schema.employees.id, noa));
    await moveEmployee(tx, A.ctx, { id: noa, userId: null, establishmentId: quai }, gare, T);
  });
  expect(await count()).toEqual([1, 0]);
  const published = new Date(now.getTime() - 5 * 86_400_000);
  expect(await accidentSince(org, quai, published, T, db)).toBe(day(-1));
  expect(await accidentSince(org, gare, published, T, db)).toBeNull();
  // La cloche regarde l'ancien restaurant, même s'il n'a rien d'autre à suivre.
  await runSafetyReminders(now, 11);
  const N = schema.notifications;
  const told = await db.select({ title: N.title }).from(N).where(eq(N.kind, "securite_a_jour"));
  expect(told.map((n) => n.title)).toEqual(["Bistrot du Quai : accident à déclarer sous 48 h"]);
});

it("C06-381 : numéro changé dans l'annuaire, la panne propose les deux ; le même numéro n'est dit qu'une fois", async () => {
  const phones = async () =>
    (await whoToCall(A.ctx, await getIssue(A.ctx, issue))).map((c) => [c.name, c.phone, c.why]);
  const contact = { establishmentId: quai, name: "Chaud Fictif", trade: "froid" as const };
  const { id } = await saveContact(A.ctx, { ...contact, phone: "0100000001" });
  const first = ["Chaud Fictif", "01 00 00 00 01", "Dépanneur de l'équipement"];
  expect(await phones()).toEqual([first]);
  await saveContact(A.ctx, { ...contact, phone: "0100000002" }, id);
  expect(await phones()).toEqual([first, ["Chaud Fictif", "01 00 00 00 02", "Autre numéro, noté dans l'annuaire"]]);
});

it("C06-382 : la personne qui suivait la panne n'a plus accès, la fiche le dit", async () => {
  const userId = await createUser({
    email: "sacha@vies.test",
    displayName: "Sacha Fictif",
    password: "Secret-Fictif-2026!",
  });
  const M = schema.memberships;
  const [m] = await db
    .insert(M)
    .values({ userId, organizationId: A.ctx.organizationId, role: "manager", allEstablishments: true })
    .returning();
  const sacha = { ...A.ctx, userId, role: "manager" as const };
  await setIssueStatus(sacha, { id: issue, status: "en_cours" });
  const taker = async () => (await issuesTakenBy(A.ctx, [await getIssue(A.ctx, issue)])).get(issue);
  expect(await taker()).toMatchObject({ by: "Sacha Fictif", gone: false });
  await removeMember(A.ctx, m!.id);
  expect(await db.select().from(M).where(eq(M.userId, userId))).toHaveLength(0);
  expect(await taker()).toMatchObject({ by: "Sacha Fictif", gone: true });
});
