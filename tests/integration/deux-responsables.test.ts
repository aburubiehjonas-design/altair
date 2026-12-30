import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift, deleteShift } from "@/lib/services/team/planning";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { addDays, mondayOf } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement. Appli Planning, tour 242 : deux responsables sur la même semaine.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, other: string, who: string;
const lundi = addDays(mondayOf(todayParis()), 7);
const heure = () => new Date(Date.now() - 5).toISOString();

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Duo");
  B = await makeTenant("Collègue");
  const co = await createCompany(A.ctx, { legalName: "Duo SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Duo Paris" })).id;
  other = (await createEstablishment(A.ctx, { companyId: co.id, name: "Duo Lyon" })).id;
  who = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Lou",
      birthName: "Exemple",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveur",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    })
  ).id;
});
afterAll(() => pool.end());

describe("deux responsables sur la même semaine", () => {
  it("publier depuis un écran ancien s'arrête une fois et nomme le collègue ; ses gestes ailleurs ne gênent pas", async () => {
    const colleague = { ...A.ctx, userId: B.ctx.userId };
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, B.ctx.userId));
    const shift = (ctx: typeof A.ctx, date: string, establishmentId = est) =>
      createShift(ctx, {
        establishmentId,
        employeeId: establishmentId === est ? who : null,
        team: "Salle",
        date,
        startTime: "10:00",
        endTime: "15:00",
      });
    const vuA = heure();
    await shift(A.ctx, lundi); // le sien
    await shift(colleague, addDays(lundi, 7)); // une autre semaine
    await shift(colleague, lundi, other); // un autre restaurant
    await expect(setWeekPublished(A.ctx, est, lundi, true, { vuA })).resolves.toBeTruthy();
    const s = await shift(colleague, addDays(lundi, 1));
    await deleteShift(colleague, s.id);
    await expect(setWeekPublished(A.ctx, est, lundi, true, { vuA })).rejects.toThrow(
      `${u!.displayName} a fait 2 changements dans cette semaine`,
    );
    // Écran relu : la publication passe. Dépublier et une adresse sans heure ne sont pas concernés.
    await new Promise((r) => setTimeout(r, 20));
    await expect(setWeekPublished(A.ctx, est, lundi, true, { vuA: heure() })).resolves.toBeTruthy();
    await expect(setWeekPublished(A.ctx, est, lundi, false, { vuA })).resolves.toBeTruthy();
    await expect(setWeekPublished(A.ctx, est, lundi, true)).resolves.toBeTruthy();
  });
});
