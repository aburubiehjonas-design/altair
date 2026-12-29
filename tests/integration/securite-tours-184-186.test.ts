/** Audit 360°, chantier 06, tours 184 à 186 : renfort blessé, accident noté en retard, machine remplacée. Données fictives. */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { maintenanceTodos } from "@/lib/services/administratif/administratif-entretien";
import {
  addAccident,
  correctAccident,
  guestStaff,
} from "@/lib/services/administratif/administratif-registre-accidents";
import { safetyPoints } from "@/lib/services/administratif/administratif-securite";
import { accidentSince } from "@/lib/services/compliance/compliance-duerp";
import { publishDuerp } from "@/lib/services/compliance/compliance-duerp-versions";
import { saveDuerpRisk, saveDuerpUnit } from "@/lib/services/compliance/compliance-duerp-saisie";
import { addQuote, decideQuote } from "@/lib/services/compliance/maintenance-devis";
import { setIssueStatus } from "@/lib/services/compliance/maintenance-etat";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { saveEquipment, setEquipmentArchived } from "@/lib/services/haccp/haccp-materiel";
import { moveEmployee } from "@/lib/services/team/employee-move";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { createEmployee } from "@/lib/services/team/team";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));
const now = new Date();
const day = (n: number) => todayParis(new Date(now.getTime() + n * 86_400_000));
const T = day(0);
let A: Awaited<ReturnType<typeof makeTenant>>, B: typeof A, quai: string, gare: string;
const person = async (firstName: string, establishmentId: string) =>
  (
    await createEmployee(A.ctx, {
      establishmentId,
      team: "Cuisine",
      firstName,
      birthName: "Fictif",
      lastName: "Fictif",
    })
  ).id;
const accident = {
  occurredOn: day(-2),
  occurredTime: "11:30",
  place: "Cuisine",
  circumstances: "Coupure en épluchant (fictif)",
  injury: "Doigt",
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Renforts");
  B = await makeTenant("Voisins");
  const co = await createCompany(A.ctx, { legalName: "Renforts SAS" });
  const place = async (name: string) => (await createEstablishment(A.ctx, { companyId: co.id, name })).id;
  quai = await place("Bistrot du Quai");
  gare = await place("Bistrot de la Gare");
});
afterAll(async () => {
  await pool.end();
});

it("C06-383 : un salarié prêté ou muté depuis se choisit pour l'accident arrivé ici, pas les autres", async () => {
  const lent = await person("Lou", gare),
    moved = await person("Noa", quai),
    stranger = await person("Max", gare);
  await createShift(A.ctx, {
    establishmentId: quai,
    employeeId: lent,
    team: "Cuisine",
    date: day(-2),
    startTime: "10:00",
    endTime: "15:00",
  });
  await db.transaction(async (tx) => {
    await tx.update(schema.employees).set({ establishmentId: gare }).where(eq(schema.employees.id, moved));
    await moveEmployee(tx, A.ctx, { id: moved, userId: null, establishmentId: quai }, gare, day(-1));
  });
  expect((await guestStaff(A.ctx, quai, T)).map((p) => p.first)).toEqual(["Lou", "Noa"]);
  expect(await guestStaff(A.ctx, gare, T)).toEqual([]);
  for (const employeeId of [lent, moved])
    expect(await addAccident(A.ctx, { ...accident, establishmentId: quai, employeeId }, T)).toMatchObject({
      employeeId,
      establishmentId: quai,
    });
  await expect(addAccident(A.ctx, { ...accident, establishmentId: quai, employeeId: stranger }, T)).rejects.toThrow(
    "introuvable dans cet établissement",
  );
  await expect(guestStaff(B.ctx, quai, T)).rejects.toThrow();
  await expect(guestStaff({ ...A.ctx, role: "staff" }, quai, T)).rejects.toThrow();
});

it("C06-384 : un accident arrivé avant la version du DUERP mais noté après demande de le relire", async () => {
  const unit = await saveDuerpUnit(A.ctx, { establishmentId: gare, name: "Cuisine" });
  await saveDuerpRisk(A.ctx, { unitId: unit.id, hazard: "coupure", situation: "Couteaux" });
  const known = await addAccident(A.ctx, { ...accident, establishmentId: gare, personName: "Zoé Fictif" }, T);
  await publishDuerp(A.ctx, gare, { note: "Création", authorName: "Direction Fictive" });
  const [v] = await db.select().from(schema.duerpVersions).where(eq(schema.duerpVersions.establishmentId, gare));
  const since = () => accidentSince(A.ctx.organizationId, gare, v!.publishedAt, T, db);
  expect(await since()).toBeNull();
  // Déjà connu à la publication : corriger sa date, même deux fois, n'en fait pas un nouvel accident.
  const once = await correctAccident(
    A.ctx,
    known.id,
    { ...accident, personName: "Zoé Fictif", occurredOn: day(-4) },
    T,
  );
  await correctAccident(A.ctx, once.id, { ...accident, personName: "Zoé Fictif", occurredOn: day(-5) }, T);
  expect(await since()).toBeNull();
  // Un ancien registre recopié ne compte pas.
  await addAccident(A.ctx, { ...accident, establishmentId: gare, personName: "Ali Fictif", occurredOn: day(-90) }, T);
  expect(await since()).toBeNull();
  await addAccident(A.ctx, { ...accident, establishmentId: gare, personName: "Eve Fictif", occurredOn: day(-3) }, T);
  expect(await since()).toBe(day(-3));
  const todo = (await safetyPoints(A.ctx, gare, { rh: true, today: T })).find((r) => r.key === "duerp-accident");
  expect(todo?.detail).toMatch(/^accident arrivé avant la version du .*, mais noté après$/);
  expect(todo?.detail).not.toContain(day(-3).split("-").reverse().join("/"));
  await publishDuerp(A.ctx, gare, { note: "Relu", authorName: "Direction Fictive" });
  const [last] = await db
    .select()
    .from(schema.duerpVersions)
    .where(eq(schema.duerpVersions.establishmentId, gare))
    .orderBy(sql`version_no desc`)
    .limit(1);
  const again = () => accidentSince(A.ctx.organizationId, gare, last!.publishedAt, T, db);
  expect(await again()).toBeNull();
  // Un arrêt posé après coup compte de la même façon.
  await setAbsence(A.ctx, { employeeId: await person("Sam", gare), date: day(-1), kind: "accident_travail" });
  expect(await again()).toBe(day(-1));
});

it("C06-385 : machine retirée après sa réparation, la facture reste attendue, la panne ouverte non", async () => {
  const add = async (name: string) =>
    (await saveEquipment(A.ctx, null, { establishmentId: quai, name, kind: "four", tempTracked: false })).id;
  const oven = await add("Four"),
    spare = await add("Four de secours");
  const { id } = await reportIssue(A.ctx, { equipmentId: oven, title: "Porte cassée", severity: "genant" }, null);
  await reportIssue(A.ctx, { equipmentId: spare, title: "Ne chauffe plus", severity: "bloquant" }, null);
  const quote = await addQuote(A.ctx, { issueId: id, repairer: "Four Service", amountHt: "150" }, null, now);
  await decideQuote(A.ctx, { id: quote.id, decision: "valide" }, now);
  await setIssueStatus(A.ctx, { id, status: "resolu", resolution: "Porte changée" });
  await db
    .update(schema.maintenanceIssues)
    .set({ resolvedAt: new Date(now.getTime() - 20 * 86_400_000) })
    .where(eq(schema.maintenanceIssues.id, id));
  for (const e of [oven, spare]) await setEquipmentArchived(A.ctx, e, true);
  const todos = await maintenanceTodos(A.ctx, { id: quai, name: "Bistrot du Quai" }, { multi: false, today: T });
  expect(todos.map((t) => t.title)).toEqual(["Facture de réparation attendue : Four"]);
});
