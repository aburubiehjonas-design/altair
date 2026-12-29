/** Audit 360°, chantier 07, tour 135 : un restaurant change ses premiers réglages, rien d'ancien ne reste. Données fictives. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { and, desc, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment, updateCompany } from "@/lib/services/account/structure";
import { listEquipment, saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { makeTenant, resetTestDatabase } from "./helpers";

type T = Awaited<ReturnType<typeof makeTenant>>;
let A: T, restaurant: string;
const O = schema.organizations;
const nomDuCompte = async (t: T) => (await db.select({ name: O.name }).from(O).where(eq(O.id, t.org.id)))[0]!.name;
const societe = async (t: T) =>
  (await db.select().from(schema.companies).where(eq(schema.companies.organizationId, t.org.id)))[0]!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Compte neuf", "owner", ["haccp"]);
  const c = await createCompany(A.ctx, { legalName: "SAS Parcours" });
  restaurant = (await createEstablishment(A.ctx, { companyId: c.id, name: "Chez Parcours" })).id;
});
afterAll(async () => {
  await pool.end();
});

it("C07-206 : la société renommée renomme le compte qui portait son nom, et le journal le dit", async () => {
  const c = await societe(A);
  await db.update(O).set({ name: c.legalName }).where(eq(O.id, A.org.id));
  await updateCompany(A.ctx, c.id, { legalName: "SAS Renommée" });
  expect(await nomDuCompte(A)).toBe("SAS Renommée");
  const L = schema.auditLog;
  const [l] = await db
    .select()
    .from(L)
    .where(and(eq(L.organizationId, A.org.id), eq(L.action, "company.update")))
    .orderBy(desc(L.id))
    .limit(1);
  expect(l!.after).toMatchObject({ accountName: "SAS Renommée" });
});

it("C07-206 : un compte nommé autrement, ou un accès limité à un restaurant, ne change pas le nom du compte", async () => {
  const c = await societe(A);
  await db.update(O).set({ name: "Groupe Essai" }).where(eq(O.id, A.org.id));
  await updateCompany(A.ctx, c.id, { legalName: "SAS Encore" });
  expect(await nomDuCompte(A)).toBe("Groupe Essai");
  await db.update(O).set({ name: "SAS Encore" }).where(eq(O.id, A.org.id));
  const limite = { ...A.ctx, establishmentIds: [restaurant] };
  await updateCompany(limite, c.id, { legalName: "SAS Limitée" });
  expect(await nomDuCompte(A)).toBe("SAS Encore");
});

it("C07-207 : un motif trop court se refuse avec un exemple de changement de plage, pas d'action corrective", async () => {
  const base = {
    establishmentId: restaurant,
    name: "Frigo bar",
    kind: "refrigerateur" as const,
    location: "Bar",
    tempTracked: true,
    tempMin: "0",
    readingsPerDay: "2",
    foodCategory: null,
  };
  const e = await saveEquipment(A.ctx, null, { ...base, tempMax: "4", thresholdReason: "" });
  const change = (thresholdReason: string) => saveEquipment(A.ctx, e.id, { ...base, tempMax: "3", thresholdReason });
  await expect(change("Terrasse")).rejects.toThrow(/pourquoi la plage change/);
  await change("Frigo passé en terrasse");
  expect(Number((await listEquipment(A.ctx, [restaurant]))[0]!.tempMax)).toBe(3);
});
