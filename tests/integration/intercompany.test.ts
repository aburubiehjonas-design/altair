import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment, createHolding } from "@/lib/services/account/structure";
import {
  IntercompanyError,
  addFlow,
  cancelFlow,
  intercompanyOverview,
  intercompanySuggestions,
  resolveSuggestion,
} from "@/lib/services/team/intercompany";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
const TODAY = "2026-12-01";
const NOV = { from: "2026-11-01", to: "2026-11-30" };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let holding: string, resto: string, est: string, invoiceId: string, txId: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Groupe");
  B = await makeTenant("Voisin");
  holding = (await createCompany(A.ctx, { legalName: "AJM Holding SAS", siren: "123456789" })).id;
  resto = (await createCompany(A.ctx, { legalName: "Soleil d'Or SARL" })).id;
  await createHolding(A.ctx, { parentCompanyId: holding, childCompanyId: resto, ownershipPct: "100" });
  est = (await createEstablishment(A.ctx, { companyId: resto, name: "Le Soleil d'Or" })).id;
  // Facture de prestations de direction émise par la holding, reçue par le restaurant (fournisseur reconnu par son SIRET).
  const [sup] = await db
    .insert(schema.suppliers)
    .values({
      organizationId: A.ctx.organizationId,
      name: "Holding AJM",
      siret: "12345678900012",
      createdBy: A.ctx.userId,
    })
    .returning();
  const [inv] = await db
    .insert(schema.purchaseInvoices)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      supplierId: sup!.id,
      invoiceNumber: "MF-11",
      invoiceDate: "2026-11-05",
      totalHt: "1500.00",
      totalVat: "300.00",
      totalTtc: "1800.00",
      createdBy: A.ctx.userId,
    })
    .returning();
  invoiceId = inv!.id;
  const [acc] = await db
    .insert(schema.bankAccounts)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      name: "Compte courant",
      openingBalance: "0",
      openingDate: "2026-01-01",
      createdBy: A.ctx.userId,
    })
    .returning();
  const [tx] = await db
    .insert(schema.bankTransactions)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      accountId: acc!.id,
      bookingDate: "2026-11-20",
      label: "VIR AJM HOLDING APPORT CCA",
      amount: "20000.00",
      rowHash: "h1",
    })
    .returning();
  txId = tx!.id;
  await db.insert(schema.bankTransactions).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    accountId: acc!.id,
    bookingDate: "2026-11-21",
    label: "CB METRO PARIS",
    amount: "-80.00",
    rowHash: "h2",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("flux entre sociétés liées", () => {
  it("repère la facture de la holding (SIRET) et le virement qui la nomme ; rien chez un autre tenant", async () => {
    const s = await intercompanySuggestions(A.ctx, TODAY);
    expect(s.map((x) => x.source).sort()).toEqual(["banque", "facture"]);
    const inv = s.find((x) => x.source === "facture")!;
    expect(inv).toMatchObject({ payerCompanyId: resto, payeeCompanyId: holding, amountHt: "1500.0000" });
    const bank = s.find((x) => x.source === "banque")!;
    expect(bank).toMatchObject({
      payerCompanyId: holding,
      payeeCompanyId: resto,
      suggestedKind: "apport_compte_courant",
    });
    expect(await intercompanySuggestions(B.ctx, TODAY)).toEqual([]);
  });

  it("accepter ou ignorer retire la pièce des suggestions ; l'ignorée ne compte pas", async () => {
    await resolveSuggestion(A.ctx, { source: "facture", id: invoiceId, kind: "management_fees" }, TODAY);
    await resolveSuggestion(A.ctx, { source: "banque", id: txId, kind: "apport_compte_courant" }, TODAY);
    expect(await intercompanySuggestions(A.ctx, TODAY)).toEqual([]);
    await expect(
      resolveSuggestion(A.ctx, { source: "facture", id: invoiceId, kind: "loyer" }, TODAY),
    ).rejects.toBeInstanceOf(IntercompanyError);
    const o = await intercompanyOverview(A.ctx, NOV);
    expect(o.flows).toHaveLength(2);
    expect(o.eliminations.internalRevenueAndCharges).toBe("1500.00");
    expect(o.balances).toEqual([
      expect.objectContaining({ nature: "compte_courant", creditorId: holding, debtorId: resto, amount: "20000.00" }),
    ]);
  });

  it("saisie, remboursement partiel, dividendes, annulation avec motif", async () => {
    await addFlow(A.ctx, {
      payerCompanyId: resto,
      payeeCompanyId: holding,
      kind: "remboursement_compte_courant",
      label: "Remboursement CCA",
      flowDate: "2026-11-25",
      amountHt: "5 000,00",
    });
    const div = await addFlow(A.ctx, {
      payerCompanyId: resto,
      payeeCompanyId: holding,
      kind: "dividendes",
      label: "Dividendes 2025",
      flowDate: "2026-11-28",
      amountHt: "10000",
    });
    let o = await intercompanyOverview(A.ctx, NOV);
    expect(o.balances[0]!.amount).toBe("15000.00");
    expect(o.eliminations).toMatchObject({ internalDividends: "10000.00", resultImpact: "-10000.00" });
    await cancelFlow(A.ctx, div.id, "Saisie en double");
    o = await intercompanyOverview(A.ctx, NOV);
    expect(o.eliminations.internalDividends).toBe("0.00");
    await expect(cancelFlow(A.ctx, div.id, "encore")).rejects.toThrow("déjà annulé");
    await expect(
      addFlow(A.ctx, {
        payerCompanyId: resto,
        payeeCompanyId: resto,
        kind: "loyer",
        label: "x",
        flowDate: "2026-11-01",
        amountHt: "1",
      }),
    ).rejects.toThrow();
    const [audit] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, div.id));
    expect(audit).toBeTruthy();
  });

  it("réservé au groupe entier et aux rôles financiers", async () => {
    const limited: AccessContext = { ...A.ctx, role: "director", establishmentIds: [est] };
    await expect(intercompanyOverview(limited, NOV)).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(intercompanyOverview({ ...A.ctx, role: "chef" }, NOV)).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(
      addFlow(
        { ...A.ctx, role: "manager" },
        {
          payerCompanyId: resto,
          payeeCompanyId: holding,
          kind: "loyer",
          label: "Loyer",
          flowDate: "2026-11-01",
          amountHt: "1",
        },
      ),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(
      addFlow(B.ctx, {
        payerCompanyId: resto,
        payeeCompanyId: holding,
        kind: "loyer",
        label: "Loyer",
        flowDate: "2026-11-01",
        amountHt: "1",
      }),
    ).rejects.toThrow("introuvables");
    expect((await intercompanyOverview({ ...A.ctx, role: "accountant" }, NOV)).flows.length).toBe(3);
  });
});
