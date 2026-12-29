/** Audit 360°, chantier 06, tours 171 à 174 : la cloche garde le texte du restaurant tel qu'il est écrit. Données fictives. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveDuerpRisk, saveDuerpUnit } from "@/lib/services/compliance/compliance-duerp-saisie";
import { addSafetyDevice } from "@/lib/services/administratif/administratif-registre-equipements";
import { runSafetyReminders } from "@/lib/services/administratif/administratif-securite";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
const now = new Date();
const day = (n: number) => todayParis(new Date(now.getTime() + n * 86_400_000));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Majuscules");
  const co = await createCompany(A.ctx, { legalName: "Majuscules SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Majuscules" })).id;
});
afterAll(async () => {
  await pool.end();
});

it("C06-375 : « EPI à acheter » reste « EPI à acheter » dans la cloche, en retard comme à prévoir", async () => {
  const unit = await saveDuerpUnit(A.ctx, { establishmentId: est, name: "Cuisine" });
  for (const [plannedAction, due] of [
    ["EPI à acheter", -3],
    ["Paul range la réserve", 5],
  ] as const)
    await saveDuerpRisk(A.ctx, {
      unitId: unit.id,
      hazard: "chute",
      situation: plannedAction,
      gravity: 2,
      probability: 2,
      plannedAction,
      actionDue: day(due),
    });
  await addSafetyDevice(A.ctx, { establishmentId: est, kind: "extincteur", location: "Salle", installedOn: day(-400) });
  expect(await runSafetyReminders(now, 11)).toBe(1);
  const N = schema.notifications;
  const [n] = await db
    .select({ body: N.body })
    .from(N)
    .where(and(eq(N.userId, A.ctx.userId), eq(N.kind, "securite_a_jour"), isNull(N.readAt)));
  expect(n!.body).toContain("(EPI à acheter)");
  expect(n!.body).toContain("(Paul range la réserve, pour le ");
  // Le reste de la phrase garde sa minuscule.
  expect(n!.body).toContain("(extincteur, installation le ");
});
