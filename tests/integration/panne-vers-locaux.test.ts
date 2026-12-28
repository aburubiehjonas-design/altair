/** Audit 360°, chantier 06, tour 115 : une panne signalée sur le mauvais équipement passe sur les locaux (C06-284). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PREMISES, PREMISES_NAME } from "@/lib/maintenance/rules";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { correctIssue, equipmentForCorrection, reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { getIssue } from "@/lib/services/compliance/maintenance-lecture";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, washer: string;
const E = schema.equipment;
const premises = () =>
  db
    .select()
    .from(E)
    .where(and(eq(E.establishmentId, est), eq(E.name, PREMISES_NAME)));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Locaux");
  B = await makeTenant("LocauxVoisin");
  const co = await createCompany(A.ctx, { legalName: "Locaux SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  const [e] = await db
    .insert(E)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      name: "Lave-vaisselle fictif",
      kind: "lave_vaisselle",
      tempTracked: false,
      position: 1,
      createdBy: A.ctx.userId,
    })
    .returning();
  washer = e!.id;
});
afterAll(async () => {
  await pool.end();
});

describe("panne passée sur les locaux", () => {
  it("les locaux sont proposés même s'ils n'ont encore jamais servi, une seule fois ensuite", async () => {
    const report = { equipmentId: washer, title: "Fuite d'eau au mur", severity: "genant" as const };
    const { id } = await reportIssue(A.ctx, report, null);
    expect(await equipmentForCorrection(A.ctx, id)).toEqual([
      { id: washer, name: "Lave-vaisselle fictif" },
      { id: PREMISES, name: PREMISES_NAME },
    ]);
    expect(await premises()).toHaveLength(0);

    await correctIssue(A.ctx, id, { ...report, equipmentId: PREMISES });
    const [row] = await premises();
    expect(await getIssue(A.ctx, id)).toMatchObject({ equipmentId: row!.id, equipmentName: PREMISES_NAME });
    // Corrigée de nouveau depuis une page restée ouverte : toujours une seule ligne « Locaux ».
    await correctIssue(A.ctx, id, { ...report, title: "Fuite d'eau derrière le mur", equipmentId: PREMISES });
    expect(await premises()).toHaveLength(1);
    expect((await equipmentForCorrection(A.ctx, id)).map((x) => x.id)).toEqual([washer, row!.id]);
  });

  it("jamais depuis un autre compte", async () => {
    const { id } = await reportIssue(A.ctx, { equipmentId: washer, title: "Porte bloquée", severity: "mineur" }, null);
    await expect(
      correctIssue(B.ctx, id, { equipmentId: PREMISES, title: "Porte bloquée", severity: "mineur" }),
    ).rejects.toThrow(/introuvable/);
  });
});
