/** Tour 45 (C01-281) : un salarié prêté signe les règles d'hygiène là où il travaille. Données fictives. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { personnelBoard, renfortsASigner, signHygieneRules } from "@/lib/services/haccp/haccp-personnel";
import { HaccpError } from "@/lib/haccp/errors";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { todayParis } from "@/lib/web/scope";
import { testPngDataUrl } from "../fixtures/png";
import { makeTenant, resetTestDatabase } from "./helpers";

const jour = (n: number) =>
  new Date(Date.parse(`${todayParis()}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let hote: string, maison: string, pret: string, ancien: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Renfort");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Renfort SAS" });
  hote = (await createEstablishment(A.ctx, { companyId: co.id, name: "Hôte" })).id;
  maison = (await createEstablishment(A.ctx, { companyId: co.id, name: "Maison" })).id;
  const salarie = async (firstName: string, date: string) => {
    const e = await createEmployee(A.ctx, { establishmentId: maison, team: "Cuisine", firstName, birthName: "Fictif" });
    await db.insert(schema.shifts).values({
      organizationId: A.ctx.organizationId,
      establishmentId: hote,
      employeeId: e.id,
      team: "Cuisine",
      date,
      startTime: "10:00",
      endTime: "15:00",
      createdBy: A.ctx.userId,
    });
    return e.id;
  };
  pret = await salarie("Ana", jour(0));
  ancien = await salarie("Zoé", jour(-10));
});
afterAll(async () => {
  await pool.end();
});

const signer = (employeeId: string) =>
  signHygieneRules(
    { ...A.ctx, role: "cuisine" },
    { establishmentId: hote, employeeId, drawing: testPngDataUrl(200, 80), agreed: true },
  );

it("au planning ici aujourd'hui : proposé à part, sans compter dans l'effectif du restaurant", async () => {
  expect(await renfortsASigner(A.ctx, hote)).toEqual([{ employeeId: pret, name: "Ana Fictif" }]);
  expect(await renfortsASigner(A.ctx, maison)).toEqual([]);
  expect((await personnelBoard(A.ctx, hote)).status.staff).toBe(0);
});

it("un ancien renfort est refusé, une autre organisation ne voit rien", async () => {
  await expect(signer(ancien)).rejects.toBeInstanceOf(HaccpError);
  await expect(renfortsASigner(B.ctx, hote)).rejects.toBeInstanceOf(PermissionDeniedError);
});

it("signé chez l'hôte : plus demandé ici, et compté signé dans son restaurant", async () => {
  await signer(pret);
  expect(await renfortsASigner(A.ctx, hote)).toEqual([]);
  const ici = (await personnelBoard(A.ctx, maison)).rows.find((r) => r.employeeId === pret);
  expect(ici?.signedAt).toBeInstanceOf(Date);
});
