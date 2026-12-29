/** Audit 360°, chantier 06, tours 234 à 236 : matériel retiré, rendez-vous d'avant, longue liste de remises. Données fictives. */
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { workGear } from "@/lib/services/administratif/administratif-remises";
import { setIssueStatus } from "@/lib/services/compliance/maintenance-etat";
import { plannedVisits } from "@/lib/services/compliance/maintenance-passages";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { addIssueNote } from "@/lib/services/compliance/maintenance-suivi";
import { saveEquipment, setEquipmentArchived } from "@/lib/services/haccp/haccp-materiel";
import { createEmployee } from "@/lib/services/team/team";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = todayParis();
const day = (n: number) => todayParis(new Date(Date.now() + n * 86_400_000));
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;

const machine = async (name: string) =>
  (
    await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name,
      kind: "autre",
      location: "",
      tempTracked: false,
      tempMin: "",
      tempMax: "",
      thresholdReason: "",
    })
  ).id;
const breakdown = async (equipmentId: string) =>
  (await reportIssue(A.ctx, { equipmentId, title: "Ne démarre plus", severity: "genant" }, null)).id;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Matériel");
  const co = await createCompany(A.ctx, { legalName: "Matériel SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot du Lac" })).id;
});
afterAll(async () => {
  await pool.end();
});

it("C06-434 : l'équipement retiré éteint aussi « Panne rouverte »", async () => {
  const id = await machine("Trancheuse");
  const issue = await breakdown(id);
  const N = schema.notifications;
  await db.insert(N).values({
    organizationId: A.ctx.organizationId,
    userId: A.ctx.userId,
    kind: "panne_rouverte",
    title: "Panne rouverte : Trancheuse",
    body: "Elle ne tourne plus.",
    href: `/maintenance/pannes/${issue}`,
  });
  const unread = () =>
    db
      .select({ id: N.id })
      .from(N)
      .where(and(eq(N.kind, "panne_rouverte"), isNull(N.readAt)));
  expect(await unread()).toHaveLength(1);
  await setEquipmentArchived(A.ctx, id, true);
  expect(await unread()).toHaveLength(0);
});

it("C06-436 : remis en service, l'ancien rendez-vous de sa panne ne revient pas ; un nouveau compte", async () => {
  const id = await machine("Four");
  const issue = await breakdown(id);
  const other = await breakdown(await machine("Plonge"));
  const visits = () => plannedVisits(A.ctx.organizationId, "maintenance_issue", [issue, other]);
  await addIssueNote(A.ctx, issue, "", db, day(3));
  await addIssueNote(A.ctx, other, "", db, day(5));
  expect((await visits()).get(issue)).toBe(day(3));
  await setEquipmentArchived(A.ctx, id, true);
  await setEquipmentArchived(A.ctx, id, false);
  expect((await visits()).has(issue)).toBe(false);
  expect((await visits()).get(other)).toBe(day(5));
  await addIssueNote(A.ctx, issue, "", db, day(8));
  expect((await visits()).get(issue)).toBe(day(8));
  await setIssueStatus(A.ctx, { id: issue, status: "resolu", resolution: "Résistance changée" });
  expect((await visits()).has(issue)).toBe(false);
});

it("C06-435 : au-delà de 1 000 remises, la plus ancienne reste sur la page et la fiche à signer", async () => {
  const { id: employeeId } = await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Cuisine",
    firstName: "Camille",
    birthName: "Fictif",
    lastName: "Fictif",
  });
  const line = (title: string, performedOn: string) => ({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    kind: "epi",
    topic: "autre",
    title,
    employeeId,
    performedOn,
    createdBy: A.ctx.userId,
  });
  await db
    .insert(schema.registerEntries)
    .values([line("Gants anti-coupure", day(-900)), ...Array.from({ length: 1000 }, () => line("Tablier", day(-10)))]);
  const gear = await workGear(A.ctx, est, T);
  expect(gear).toHaveLength(1001);
  expect(gear.at(-1)!.title).toBe("Gants anti-coupure");
});
