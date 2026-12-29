/**
 * Responsable qui a aussi une fiche salarié (audit 360°, chantier 16, tours 169 à 171) : ALTAIR ne lui annonce pas ce qu'il vient
 * de faire lui-même. Données fictives uniquement.
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { jourParis } from "@/lib/format/date-heure";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { loadAccessContext } from "@/lib/services/core/access";
import { createUser } from "@/lib/services/core/auth";
import { decideAbsenceRequest, requestAbsence } from "@/lib/services/team/employee-demandes";
import { decideAdvance, requestAdvance } from "@/lib/services/team/payroll-deductions";
import { createShift } from "@/lib/services/team/planning";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { runPlanningNotices } from "@/lib/services/team/planning-notices";
import { createEmployee } from "@/lib/services/team/team";
import { addDays, mondayOf } from "@/lib/team/planning";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, chef: string, lina: string, linaUser: string, second: AccessContext;
const monday = addDays(mondayOf(jourParis()), 14);
const N = schema.notifications;

const told = async (kind: string) =>
  (
    await db
      .select({ userId: N.userId })
      .from(N)
      .where(and(eq(N.organizationId, A.org.id), eq(N.kind, kind)))
  )
    .map((n) => n.userId)
    .sort();
const shift = (ctx: AccessContext, employeeId: string, day: number) =>
  createShift(ctx, {
    establishmentId: est,
    employeeId,
    team: "Salle",
    date: addDays(monday, day),
    startTime: "10:00",
    endTime: "15:00",
    breakMinutes: 0,
  } as Parameters<typeof createShift>[1]);
/** Passe du planificateur, une fois le planning laissé tranquille. */
const later = () => runPlanningNotices(new Date(Date.now() + 60 * 60_000));

const employee = async (firstName: string, userId: string) => {
  const e = await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Salle",
    firstName,
    birthName: "Exemple",
    lastName: "Exemple",
    contract: {
      kind: "cdi",
      startDate: "2026-01-05",
      position: "Serveur",
      weeklyHours: "35",
      hourlyRateGross: "13",
    },
  } as Parameters<typeof createEmployee>[1]);
  await db.update(schema.employees).set({ userId }).where(eq(schema.employees.id, e.id));
  return e.id;
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Ses gestes");
  const co = await createCompany(A.ctx, { legalName: "Ses gestes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
  const account = async (email: string, displayName: string, role: "staff" | "admin") => {
    const id = await createUser({ email, displayName, password: "MotDePasseTest-123" });
    await db
      .insert(schema.memberships)
      .values({ userId: id, organizationId: A.org.id, role, allEstablishments: role === "admin" });
    return id;
  };
  linaUser = await account("lina@exemple.test", "Lina", "staff");
  second = (await loadAccessContext(await account("sam@exemple.test", "Sam", "admin"), A.org.id))!;
  chef = await employee("Chef", A.userId);
  lina = await employee("Lina", linaUser);
});
afterAll(() => pool.end());
beforeEach(async () => {
  await db.delete(N);
  await db.delete(schema.notificationDeliveries);
});

it("planning publié puis retiré : l'équipe est prévenue, pas celui qui publie (C16-312)", async () => {
  await shift(A.ctx, chef, 0);
  await shift(A.ctx, lina, 0);
  await setWeekPublished(A.ctx, est, monday, true);
  expect(await told("planning")).toEqual([linaUser]);
  await db.delete(N);
  await setWeekPublished(A.ctx, est, monday, false);
  expect(await told("planning")).toEqual([linaUser]);
  // Publié par un collègue : lui aussi l'apprend.
  await db.delete(N);
  await db.delete(schema.notificationDeliveries);
  await setWeekPublished(second, est, monday, true);
  expect(await told("planning")).toEqual([A.userId, linaUser].sort());
});

it("semaine publiée, puis changée : prévenu seulement si un collègue y a touché (C16-312)", async () => {
  await shift(A.ctx, chef, 7);
  await shift(A.ctx, lina, 7);
  await setWeekPublished(A.ctx, est, addDays(monday, 7), true);
  await db.delete(N);
  await db.delete(schema.notificationDeliveries);
  await shift(A.ctx, chef, 8);
  await shift(A.ctx, lina, 8);
  await later();
  expect(await told("planning")).toEqual([linaUser]);
  // Sa version est à jour : la passe suivante n'a plus rien à lui dire non plus.
  await db.delete(N);
  await later();
  expect(await told("planning")).toEqual([]);
  await shift(second, chef, 9);
  await later();
  expect(await told("planning")).toEqual([A.userId]);
});

it("sa propre demande d'absence ou d'acompte, acceptée par lui-même : aucune réponse à lire (C16-313)", async () => {
  const self = (await loadAccessContext(A.userId, A.org.id))!;
  const day = addDays(monday, 21);
  await requestAbsence(self, { kind: "conge_paye", part: "journee", startDate: day, endDate: day });
  const [r] = await db.select().from(schema.absenceRequests).where(eq(schema.absenceRequests.employeeId, chef));
  await decideAbsenceRequest(self, r!.id, true);
  const a = await requestAdvance(self, { month: monday.slice(0, 7), amount: "50" });
  await decideAdvance(self, a.id, true);
  expect(await told("absence_reponse")).toEqual([]);
  expect(await told("acompte_reponse")).toEqual([]);
});
