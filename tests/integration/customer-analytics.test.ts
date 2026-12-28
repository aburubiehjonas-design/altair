import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { anonymizeCustomer } from "@/lib/services/reservations/customers-effacement";
import { createCustomer, setConsent } from "@/lib/services/reservations/customers";
import { customerAnalysis } from "@/lib/services/reservations/customer-analytics";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, companyId: string;
const TODAY = "2026-11-30";
const ids: Record<string, string> = {};

async function visit(customerId: string, day: string, status = "terminee", establishmentId = est) {
  const at = new Date(`${day}T19:00:00Z`);
  await db.insert(schema.reservations).values({
    organizationId: A.ctx.organizationId,
    establishmentId,
    customerId,
    day,
    time: "20:00",
    startsAt: at,
    endsAt: new Date(at.getTime() + 7_200_000),
    covers: 2,
    status,
    name: "Client test",
    createdBy: A.ctx.userId,
  });
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Analyse");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Bistrot SAS" });
  companyId = co.id;
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Cave" })).id;
  for (const k of ["perdu", "fidele", "nouveau", "efface"])
    ids[k] = (await createCustomer(A.ctx, { lastName: `An ${k}`, email: `${k}.an@example.com` })).id;
  await setConsent(A.ctx, ids.perdu!, { email: true, sms: false, source: "ecrit" });
  for (const d of ["2026-01-01", "2026-02-01", "2026-03-01"]) await visit(ids.perdu!, d);
  for (const d of ["2026-10-01", "2026-11-01"]) await visit(ids.fidele!, d);
  await visit(ids.fidele!, "2026-11-15", "no_show");
  await visit(ids.nouveau!, "2026-11-20", "terminee", est2);
  await visit(ids.efface!, "2026-11-21");
  await anonymizeCustomer(A.ctx, ids.efface!);
});
afterAll(async () => {
  await pool.end();
});

describe("analyse de la clientèle (service)", () => {
  it("Figures sur 12 mois, clients anonymisés exclus, périmètre d'établissement", async () => {
    const a = await customerAnalysis(A.ctx, "all", TODAY);
    expect(a.figures.active!.value).toBe("3");
    expect(a.figures.returning!).toMatchObject({ value: "66.7", status: "estimated" });
    expect(a.figures.noShow!.value).toBe("14.3");
    expect(a.atRisk.map((x) => [x.name, x.reachable])).toEqual([["An perdu", true]]);
    // Aucune vente importée : couverts identifiés et valeur en « Donnée manquante », jamais 0.
    expect(a.figures.identified!.value).toBeNull();
    expect(a.figures.value!.value).toBeNull();
    const one = await customerAnalysis(A.ctx, est2, TODAY);
    expect(one.figures.active!.value).toBe("1");
    expect(one.top.map((t) => t.name)).toEqual(["An nouveau"]);
  });

  it("plus de 50 habitués déjà attendus ne cachent pas ceux qui ne viennent plus (C12-304)", async () => {
    const habitue = async (name: string, last: string, booked = false) => {
      const [c] = await db
        .insert(schema.customers)
        .values({ organizationId: A.ctx.organizationId, lastName: name })
        .returning({ id: schema.customers.id });
      for (const d of ["2025-01-10", "2025-02-10", last]) await visit(c!.id, d, "terminee", est3);
      if (booked) await visit(c!.id, "2026-12-20", "confirmee", est3);
    };
    const est3 = (await createEstablishment(A.ctx, { companyId, name: "Le Troisième" })).id;
    for (let i = 0; i < 51; i++) await habitue(`Attendu ${i}`, "2026-08-10", true);
    await habitue("Perdu de vue", "2026-05-10");
    const a = await customerAnalysis(A.ctx, est3, TODAY);
    expect(a.atRisk.map((x) => x.name)).toEqual(["Perdu de vue"]);
    expect(a.atRiskTotal).toBe(1);
    // La liste s'arrête à 50, le nombre exact est rendu à part.
    for (let i = 0; i < 50; i++) await habitue(`Parti ${i}`, "2026-06-10");
    const b = await customerAnalysis(A.ctx, est3, TODAY);
    expect([b.atRisk.length, b.atRiskTotal]).toEqual([50, 51]);
    expect(b.atRisk.some((x) => x.name === "Perdu de vue")).toBe(false);
  });

  it("sans droit finance : pas de croisement avec le chiffre d'affaires", async () => {
    const a = await customerAnalysis({ ...A.ctx, role: "chef" }, "all", TODAY);
    expect(a.figures.identified).toBeUndefined();
    expect(a.figures.value).toBeUndefined();
  });

  it("couverts identifiés : les mêmes jours des deux côtés (C19-150)", async () => {
    const [batch] = await db
      .insert(schema.salesImportBatches)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        source: "csv",
        fileName: "caisse.csv",
        fileSha256: "analyse",
        rowCount: 1,
        totalHt: "0",
        totalTtc: "0",
        periodFrom: "2026-11-01",
        periodTo: "2026-11-01",
        status: "completed",
        importedBy: A.ctx.userId,
      })
      .returning({ id: schema.salesImportBatches.id });
    await db.insert(schema.salesEntries).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      batchId: batch!.id,
      businessDate: "2026-11-01",
      ticketRef: "T1",
      formatVersion: 2,
      product: "Menu",
      quantity: "1",
      amountHt: "200.00",
      vatRate: "0.1000",
      vatAmount: "20.00",
      amountTtc: "220.00",
      covers: 10,
      rowHash: "analyse-1",
    });
    // Caisse reliée le 1er novembre : 2 couverts identifiés sur 10 ce jour-là, et non 12 couverts d'une année sur 10.
    const a = await customerAnalysis(A.ctx, "all", TODAY);
    expect(a.figures.identified!.value).toBe("20.0");
  });

  it("droits et isolement", async () => {
    await expect(customerAnalysis({ ...A.ctx, role: "viewer" }, "all", TODAY)).rejects.toThrow(PermissionDeniedError);
    const b = await customerAnalysis(B.ctx, "all", TODAY);
    expect(b.figures.active!.value).toBe("0");
    await expect(customerAnalysis(B.ctx, est, TODAY)).rejects.toThrow();
  });
});
