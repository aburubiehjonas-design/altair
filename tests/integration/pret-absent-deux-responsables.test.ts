/** Appli Planning, tour 209 : salarié prêté, un responsable par restaurant. Qui pose l'absence, qui est prévenu, une seule fois. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { loadAccessContext } from "@/lib/services/core/access";
import { createUser } from "@/lib/services/core/auth";
import { shiftsToCover } from "@/lib/services/team/arrets-envoyes";
import { removeAbsenceUntil } from "@/lib/services/team/planning-absence-suite";
import { removeAbsence, setAbsence } from "@/lib/services/team/planning-absences";
import { createShift } from "@/lib/services/team/planning";
import { createEmployee } from "@/lib/services/team/team";
import { addDays, mondayOf } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let home: string, host: string, id: string;
let port: string, gare: string, both: string;
const MON = addDays(mondayOf(todayParis()), 14),
  day = (n: number) => addDays(MON, n);
const N = schema.notifications;

const manager = async (name: string, ests: string[]) => {
  const userId = await createUser({ email: `${name}@test.local`, displayName: name, password: "MotDePasseTest-123" });
  const [m] = await db
    .insert(schema.memberships)
    .values({ userId, organizationId: A.org.id, role: "manager", allEstablishments: false })
    .returning();
  await db
    .insert(schema.membershipEstablishments)
    .values(ests.map((establishmentId) => ({ membershipId: m!.id, establishmentId })));
  return userId;
};
const as = async (userId: string) => (await loadAccessContext(userId, A.org.id))!;
const told = (userId: string) =>
  db
    .select({ title: N.title, body: N.body, href: N.href })
    .from(N)
    .where(and(eq(N.userId, userId), inArray(N.kind, ["pret_absent", "pret_disponible"])))
    .orderBy(N.createdAt);
const absences = () =>
  db
    .select()
    .from(schema.planningAbsences)
    .where(eq(schema.planningAbsences.employeeId, id))
    .orderBy(schema.planningAbsences.date);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Deux responsables");
  const co = await createCompany(A.ctx, { legalName: "Deux responsables SAS" });
  home = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Port" })).id;
  host = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Gare" })).id;
  const [group] = await db.insert(schema.establishmentGroups).values({ name: "Groupe" }).returning();
  await db
    .insert(schema.establishmentGroupEstablishments)
    .values([home, host].map((establishmentId) => ({ groupId: group!.id, establishmentId })));
  [port, gare, both] = [
    await manager("port", [home]),
    await manager("gare", [host]),
    await manager("both", [home, host]),
  ];
  id = (
    await createEmployee(A.ctx, {
      establishmentId: home,
      team: "Salle",
      firstName: "Nina",
      birthName: "Fictive",
      email: "nina@test.local",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    })
  ).id;
  for (const [est, d] of [
    [home, 0],
    [host, 2],
    [host, 3],
  ] as const)
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: id,
      team: "Salle",
      date: day(d),
      startTime: "18:00",
      endTime: "23:00",
      breakMinutes: 0,
    });
});
afterAll(async () => {
  await pool.end();
});

it("le responsable du second restaurant ne peut pas poser l'absence à la place du sien", async () => {
  await expect(setAbsence(await as(gare), { employeeId: id, date: day(2), kind: "maladie" })).rejects.toThrow();
  expect(await absences()).toHaveLength(0);
});

it("absence dans son restaurant seulement : l'autre responsable n'est pas dérangé", async () => {
  await setAbsence(await as(port), { employeeId: id, date: day(0), kind: "conge_paye" });
  expect(await told(gare)).toHaveLength(0);
});

it("absence les jours prêtés : l'autre responsable a les services à confier, sans le motif, une seule fois", async () => {
  const input = { employeeId: id, date: day(2), until: day(3), kind: "maladie" as const };
  await setAbsence(await as(port), input);
  await setAbsence(await as(port), input);
  for (const u of [gare, both]) {
    const got = await told(u);
    expect(got).toHaveLength(1);
    expect(got[0]!.title).toBe("À remplacer à La Gare : Nina FICTIVE");
    expect(got[0]!.body).toMatch(/À confier à quelqu'un d'autre : .*18:00 – 23:00.*, .*18:00 – 23:00/);
    expect(got[0]!.body).not.toMatch(/malad|arrêt|Gare/i);
    expect(got[0]!.href).toBe(`/planning?e=${host}&semaine=${MON}`);
  }
  // Celui qui vient de poser l'absence la connaît, et ne gère pas La Gare.
  expect(await told(port)).toHaveLength(0);
});

it("absence retirée : l'autre responsable apprend qu'il revient, une alerte pour toute la suite", async () => {
  const first = (await absences()).find((a) => a.date === day(2))!;
  await removeAbsenceUntil(await as(port), first.id, day(3));
  const got = await told(gare);
  expect(got).toHaveLength(2);
  expect(got[1]!.title).toBe("De nouveau disponible à La Gare : Nina FICTIVE");
});

it("responsable des deux restaurants : pas d'alerte pour son propre geste", async () => {
  const before = (await told(both)).length;
  await setAbsence(await as(both), { employeeId: id, date: day(3), kind: "conge_paye" });
  expect(await told(both)).toHaveLength(before);
  expect(await told(gare)).toHaveLength(3);
  await removeAbsence(await as(both), (await absences()).find((a) => a.date === day(3))!.id);
  expect(await told(both)).toHaveLength(before);
});

it("arrêt envoyé : les services à confier disent dans quel restaurant", async () => {
  const rows = await shiftsToCover(
    A.org.id,
    { id, establishmentId: home },
    { from: day(0), to: day(3) } as Parameters<typeof shiftsToCover>[2],
    db,
  );
  expect(rows.map((r) => r.place ?? null)).toEqual(["La Gare", "La Gare"]);
});
