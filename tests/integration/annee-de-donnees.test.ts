/** Vitesse, tour 96 : pages d'un restaurant qui a un an de relevés bancaires et de lignes de caisse. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { listAccounts, saveAccount } from "@/lib/services/finance/bank";
import { importStatement } from "@/lib/services/finance/bank-releves";
import { listSalePayments, listSales } from "@/lib/services/finance/sales";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Une année");
  const companyId = (await createCompany(A.ctx, { legalName: "Une année SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId, name: "Une année" })).id;
});
afterAll(async () => {
  await pool.end();
});

const compte = async (name: string) =>
  (await saveAccount(A.ctx, null, { establishmentId: est, name, openingBalance: "1000", openingDate: "2026-01-01" }))
    .id;

describe("comptes bancaires", () => {
  it("chaque compte est contrôlé sur son propre dernier jour", async () => {
    const juste = await compte("Juste"),
      faux = await compte("Faux");
    const releve = async (accountId: string, ...rows: string[]) => {
      const content = ["Date;Libellé;Montant;Solde", ...rows].join("\n");
      expect(await importStatement(A.ctx, { accountId, fileName: "r.csv", content })).toMatchObject({ ok: true });
    };
    await releve(juste, "01/06/2026;REMISE CB;100,00;1100,00", "05/06/2026;LOYER;-300,00;800,00");
    await releve(faux, "05/06/2026;REMISE CB;100,00;1100,00", "09/07/2026;LOYER;-300,00;790,00");
    const comptes = await listAccounts(A.ctx, est);
    const de = (id: string) => comptes.find((c) => c.account.id === id)!;
    expect(de(juste)).toMatchObject({ balance: "800.00", lastOperation: "2026-06-05", statementGap: null });
    expect(de(faux)).toMatchObject({ balance: "800.00", lastOperation: "2026-07-09" });
    expect(de(faux).statementGap).not.toBeNull();
  });

  it("le dernier jour est cherché une fois, pas une fois par opération", async () => {
    const id = await compte("Un an");
    await db.execute(sql`
      insert into bank_transactions (organization_id, establishment_id, account_id, booking_date, label, amount, row_hash)
      select ${A.org.id}, ${est}, ${id}, date '2026-01-01' + n / 20, 'OPERATION ' || n, 1, 'an-' || n
      from generate_series(0, 5999) n`);
    const debut = performance.now();
    const lu = (await listAccounts(A.ctx, est)).find((c) => c.account.id === id)!;
    expect(lu).toMatchObject({ balance: "7000.00", transactions: 6000 });
    // Quelques millisecondes ici ; plus de 10 s avec une recherche par opération.
    expect(performance.now() - debut).toBeLessThan(3000);
  });
});

describe("lignes de caisse", () => {
  it("lecture directe : exactement les valeurs que rend Drizzle, vides comprises", async () => {
    const s = schema.salesEntries;
    const [lot] = await db
      .insert(schema.salesImportBatches)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        source: "csv_altair_v2",
        fileName: "ventes.csv",
        fileSha256: "0".repeat(64),
        rowCount: 2,
        totalHt: "0",
        totalTtc: "0",
        periodFrom: "2026-03-01",
        periodTo: "2026-03-29",
        status: "completed",
        importedBy: A.userId,
      })
      .returning({ id: schema.salesImportBatches.id });
    const commun = { organizationId: A.org.id, establishmentId: est, batchId: lot!.id };
    await db.insert(s).values([
      {
        ...commun,
        businessDate: "2026-03-29",
        ticketRef: " 00042 ",
        category: "Plats",
        amountHt: "-9.10",
        vatRate: "0.1",
        vatAmount: "-0.91",
        amountTtc: "-10.01",
        covers: 0,
        paymentMethod: "carte",
        formatVersion: 2,
        lineRef: "1",
        soldTime: "02:30",
        service: "Midi",
        product: 'Bœuf « maison », "l\'été"',
        quantity: "-1.5",
        serverName: "Zoé",
        tableLabel: "12",
        channel: "sur_place",
        discountTtc: "0",
        compTtc: "1234567.8",
        productCode: "007",
        rowHash: "a",
      },
      {
        ...commun,
        businessDate: "2026-03-01",
        ticketRef: "43",
        amountHt: "10",
        vatRate: "0",
        vatAmount: "0",
        amountTtc: "10",
        rowHash: "b",
      },
    ]);
    const parId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1);
    const lues = await listSales(A.ctx, [est], { from: "2026-03-01", to: "2026-03-31" });
    const attendues = (await db.select().from(s).where(eq(s.establishmentId, est))).map(
      ({ organizationId: _o, rowHash: _h, createdAt: _c, ...ligne }) => ligne,
    );
    expect(lues).toHaveLength(2);
    expect([...lues].sort(parId)).toStrictEqual(attendues.sort(parId));

    const r = schema.salesPayments;
    await db.insert(r).values({
      ...commun,
      businessDate: "2026-03-29",
      ticketRef: " 00042 ",
      method: "Titre-restaurant",
      amountTtc: "-10.01",
      rowHash: "c",
    });
    const [attendu] = await db.select().from(r).where(eq(r.establishmentId, est));
    const { organizationId: _o, rowHash: _h, createdAt: _c, ...paiement } = attendu!;
    expect(await listSalePayments(A.ctx, [est], { from: "2026-03-01", to: "2026-03-31" })).toStrictEqual([paiement]);
  });
});
