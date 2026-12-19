/** « Dirigeant non salarié » dans Nouveau salarié (demande de Jonas du 19/12). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { quickHire } from "@/lib/services/account/onboarding";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Dirigeant");
  const co = await createCompany(A.ctx, { legalName: "Société D" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Resto D" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("dirigeant non salarié", () => {
  it("embauche rapide : mandat, équipe Direction, sans heures ni taux", async () => {
    const r = await quickHire(A.ctx, {
      establishmentId: est,
      firstName: "Paul",
      birthName: "Fictif",
      position: "Gérant",
      kind: "dirigeant",
      startDate: "2026-12-01",
      weeklyHours: "35",
      hourlyRateGross: "",
    });
    expect(r.employee.team).toBe("Direction");
    const [c] = await db
      .select()
      .from(schema.employeeContracts)
      .where(eq(schema.employeeContracts.employeeId, r.employee.id));
    expect(c).toMatchObject({ kind: "dirigeant", position: "Gérant", weeklyHours: null, hourlyRateGross: null });
  });
});
