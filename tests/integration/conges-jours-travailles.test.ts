import { afterAll, beforeAll, expect, it } from "vitest";
import { asc, eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { lireJoursTravailles } from "@/lib/services/team/leave";
import { dayMinutesAcross } from "@/lib/team/day-hours";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string;
const ids: string[] = [];

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("JoursTravailles");
  B = await makeTenant("JoursTravaillesAutre");
  const co = await createCompany(A.ctx, { legalName: "Jours SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Jours" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Jours" })).id;
  for (const firstName of ["Eva", "Max"])
    ids.push(
      (
        await createEmployee(A.ctx, {
          establishmentId: est,
          team: "Cuisine",
          firstName,
          birthName: "Exemple",
          contract: {
            kind: "cdi",
            startDate: "2025-06-01",
            position: "Commis",
            weeklyHours: "39",
            hourlyRateGross: "12",
          },
        })
      ).id,
    );
});
afterAll(() => pool.end());

const service = (employeeId: string, date: string, establishmentId: string, valide: boolean, startTime: string) =>
  db.insert(schema.shifts).values({
    organizationId: A.ctx.organizationId,
    establishmentId,
    employeeId,
    team: "Cuisine",
    date,
    startTime,
    endTime: "15:00",
    breakMinutes: 30,
    actualEnd: valide ? "15:40" : null,
    validatedAt: valide ? new Date("2026-11-20T10:00:00Z") : null,
    createdBy: A.ctx.userId,
  });
const pointe = async (employeeId: string, day: string, establishmentId: string, h: [string, string], status = "ok") => {
  for (const [i, kind] of (["in", "out"] as const).entries())
    await db.insert(schema.clockEvents).values({
      organizationId: A.ctx.organizationId,
      establishmentId,
      employeeId,
      kind,
      at: new Date(`${day}T${h[i]}:00+01:00`),
      day,
      source: "borne",
      status,
      createdBy: A.ctx.userId,
    });
};

it("C10-165 : les jours travaillés sont ceux que donnent toutes les lignes brutes", async () => {
  const [eva, max] = ids as [string, string];
  // Validé et pointé : les heures validées ; validé à moitié : le pointage ; prévu seul : rien ; à valider : rien.
  await service(eva, "2026-11-02", est, true, "09:00");
  await pointe(eva, "2026-11-02", est, ["08:00", "20:00"]);
  await service(eva, "2026-11-03", est, true, "09:00");
  await service(eva, "2026-11-03", est, false, "12:00");
  await pointe(eva, "2026-11-03", est, ["09:10", "16:00"]);
  await service(eva, "2026-11-04", est, false, "09:00");
  await pointe(eva, "2026-11-05", est, ["09:00", "12:00"], "a_valider");
  // Prêtée : validée dans un restaurant, pointée dans l'autre le même jour.
  await service(eva, "2026-11-06", est, true, "09:00");
  await pointe(eva, "2026-11-06", est2, ["18:00", "22:00"]);
  // Coupure pointée sans service prévu, et un jour après la date demandée.
  await pointe(max, "2026-11-06", est, ["18:05", "23:00"]);
  await pointe(max, "2026-11-06", est, ["10:00", "14:00"]);
  await pointe(max, "2026-11-20", est, ["10:00", "14:00"]);

  const lu = await lireJoursTravailles(A.ctx.organizationId, ids, "2026-11-15", db);
  const shifts = await db.select().from(schema.shifts).where(eq(schema.shifts.organizationId, A.ctx.organizationId));
  const events = await db
    .select()
    .from(schema.clockEvents)
    .where(eq(schema.clockEvents.organizationId, A.ctx.organizationId))
    .orderBy(asc(schema.clockEvents.at));
  const jours = Array.from({ length: 15 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
  for (const id of ids)
    expect(lu.get(id)).toEqual(
      jours.flatMap((d) => {
        const minutes = dayMinutesAcross(
          shifts.filter((s) => s.employeeId === id && s.date === d),
          events.filter((e) => e.employeeId === id && e.day === d),
          { plannedFallback: "published", published: false },
        );
        return minutes > 0 ? [[d, minutes]] : [];
      }),
    );
  // Et les valeurs attendues, écrites à la main.
  expect(lu.get(eva)).toEqual([
    ["2026-11-02", 370],
    ["2026-11-03", 410],
    ["2026-11-06", 610],
  ]);
  expect(lu.get(max)).toEqual([["2026-11-06", 535]]);
  // Une autre organisation ne lit rien de ces salariés.
  expect((await lireJoursTravailles(B.ctx.organizationId, ids, "2026-11-15", db)).get(eva)).toEqual([]);
});
