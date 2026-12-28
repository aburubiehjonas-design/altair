import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { addRule, createDefaultRules, listAccounts, saveAccount } from "@/lib/services/finance/bank";
import { importStatement } from "@/lib/services/finance/bank-releves";
import {
  listTransactions,
  matchInvoice,
  matchSuggestions,
  setCategory,
  setInvoicePaid,
  unmatchInvoice,
} from "@/lib/services/finance/bank-mouvements";
import { savePlanItem, treasury } from "@/lib/services/finance/bank-tresorerie";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { dashboardTiles } from "@/lib/services/steering/dashboard";
import { addDays } from "@/lib/reservations/rules";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, acc: string, metro: string, inv1: string, inv2: string;
const line = (price: string) => ({
  label: "Saumon",
  category: "food" as const,
  quantity: "10",
  unit: "kg" as const,
  unitPriceHt: price,
  vatRate: "5,5",
  trackPrice: true,
});
const csv = (rows: string[]) => ["Date;Libellé;Montant;Solde", ...rows].join("\n");

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Banque");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Banque SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  metro = (await createSupplier(A.ctx, { name: "Metro France", paymentTermsDays: 30 })).id;
  inv1 = (
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: metro,
      invoiceNumber: "F-1",
      invoiceDate: "2026-11-20",
      dueDate: "2026-12-05",
      lines: [line("20.00")],
    })
  ).id; // 211,00 TTC
  inv2 = (
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: metro,
      invoiceNumber: "F-2",
      invoiceDate: "2026-11-28",
      lines: [line("30.00")],
    })
  ).id; // 316,50 TTC, échéance +30 j
});
afterAll(async () => {
  await pool.end();
});

describe("banque", () => {
  it("compte : solde d'ouverture, IBAN réduit aux 4 derniers caractères, droits", async () => {
    const a = await saveAccount(A.ctx, null, {
      establishmentId: est,
      name: "Compte courant",
      bankName: "Banque X",
      ibanLast4: "FR76 3000 4000 0312 3456 7890 143",
      openingBalance: "5000,00",
      openingDate: "2026-12-01",
      alertThreshold: "1000",
    });
    acc = a.id;
    expect(a.ibanLast4).toBe("0143");
    await expect(
      saveAccount({ ...A.ctx, role: "manager" }, null, {
        establishmentId: est,
        name: "X",
        openingBalance: "0",
        openingDate: "2026-12-01",
      }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      saveAccount(B.ctx, null, { establishmentId: est, name: "X", openingBalance: "0", openingDate: "2026-12-01" }),
    ).rejects.toThrow(PermissionDeniedError);
  });

  it("import : classement par règles, rapprochement automatique sûr, doublons ignorés au réimport", async () => {
    expect(await createDefaultRules(A.ctx)).toBeGreaterThan(5);
    const file = csv([
      "01/12/2026;REMISE CARTE 3012;1250,40;6250,40",
      "02/12/2026;PRLV SEPA URSSAF;-890,00;5360,40",
      "03/12/2026;VIR METRO FRANCE F-1;-211,00;5149,40",
      "04/12/2026;CHQ 000123;-75,00;5074,40",
      "30/11/2026;ANCIENNE OPERATION;-10,00;5000,00",
    ]);
    const r = await importStatement(A.ctx, { accountId: acc, fileName: "decembre.csv", content: file });
    expect(r).toMatchObject({ ok: true, rows: 5, inserted: 5, duplicates: 0, matched: 1 });
    const again = await importStatement(A.ctx, { accountId: acc, fileName: "decembre-bis.csv", content: file });
    expect(again).toMatchObject({ ok: true, inserted: 0, duplicates: 5 });
    const [i1] = await db.select().from(schema.purchaseInvoices).where(eq(schema.purchaseInvoices.id, inv1));
    expect(i1!.paidAt).toBe("2026-12-03");
    const [acct] = await listAccounts(A.ctx, est);
    // 5000 + 1250,40 − 890 − 211 − 75 (l'opération du 30/11 est avant l'ouverture) = 5074,40 = solde du relevé.
    expect(acct).toMatchObject({ balance: "5074.40", toClassify: 2, statementGap: null });
    const list = await listTransactions(A.ctx, { establishmentId: est, category: "a_classer" });
    expect(list.rows.map((x) => x.label).sort()).toEqual(["ANCIENNE OPERATION", "CHQ 000123"]);
    const bad = await importStatement(A.ctx, { accountId: acc, fileName: "x.csv", content: "n'importe quoi" });
    expect(bad.ok).toBe(false);
  });

  it("classement à la main, règle appliquée aux opérations à classer, rapprochement manuel puis retrait", async () => {
    const { rows } = await listTransactions(A.ctx, { establishmentId: est, q: "CHQ" });
    const mots = await listTransactions(A.ctx, { establishmentId: est, q: "opération  ancienne" });
    expect(mots.rows.map((x) => x.label)).toEqual(["ANCIENNE OPERATION"]);
    await setCategory(A.ctx, rows[0]!.id, "entretien", "Plombier");
    const r = await addRule(
      A.ctx,
      { keyword: "ancienne", direction: "out", category: "autre_sortie" },
      { applyToExisting: true },
    );
    expect(r.applied).toBe(1);
    await importStatement(A.ctx, {
      accountId: acc,
      fileName: "suite.csv",
      content: csv(["06/12/2026;VIREMENT 316,50 REF X;-316,50;"]),
    });
    const tx = (await listTransactions(A.ctx, { establishmentId: est, q: "316" })).rows[0]!;
    expect(tx.purchaseInvoiceId).toBeNull(); // pas de nom du fournisseur : pas de rapprochement automatique
    const sugg = await matchSuggestions(A.ctx, tx.id);
    expect(sugg.map((s) => s.invoiceNumber)).toEqual(["F-2"]);
    await matchInvoice(A.ctx, tx.id, inv2);
    await expect(setCategory(A.ctx, tx.id, "loyer")).rejects.toThrow(/rapprochée/);
    await expect(setInvoicePaid(A.ctx, inv2, null)).rejects.toThrow(/rapprochée/);
    await unmatchInvoice(A.ctx, tx.id);
    const [i2] = await db.select().from(schema.purchaseInvoices).where(eq(schema.purchaseInvoices.id, inv2));
    expect(i2!.paidAt).toBeNull();
  });

  it("une facture rapprochée au même moment de deux opérations : une seule la paie (C12-063)", async () => {
    await importStatement(A.ctx, {
      accountId: acc,
      fileName: "deux.csv",
      content: csv(["07/12/2026;VIREMENT UN;-316,50;", "08/12/2026;VIREMENT DEUX;-316,50;"]),
    });
    const ops = await Promise.all(
      ["VIREMENT UN", "VIREMENT DEUX"].map(
        async (q) => (await listTransactions(A.ctx, { establishmentId: est, q })).rows[0]!,
      ),
    );
    const r = await Promise.allSettled(ops.map((o) => matchInvoice(A.ctx, o.id, inv2)));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    // La base refusait déjà le second lien, par une erreur technique : il reçoit maintenant le motif, qu'il arrive
    // pendant l'autre rapprochement ou juste après.
    expect(r.find((x) => x.status === "rejected")).toMatchObject({
      reason: { message: expect.stringContaining("annulée ou déjà payée") },
    });
    const T = schema.bankTransactions;
    const liees = await db.select().from(T).where(eq(T.purchaseInvoiceId, inv2));
    expect(liees).toHaveLength(1);
    const payee = async () =>
      (await db.select().from(schema.purchaseInvoices).where(eq(schema.purchaseInvoices.id, inv2)))[0]!.paidAt;
    expect(await payee()).toBe(liees[0]!.bookingDate);
    // Retiré à deux : une fois ; la facture redevient à payer et peut être rapprochée de l'autre opération.
    const u = await Promise.allSettled([0, 1].map(() => unmatchInvoice(A.ctx, liees[0]!.id)));
    expect(u.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await payee()).toBeNull();
    await db.delete(T).where(
      inArray(
        T.id,
        ops.map((o) => o.id),
      ),
    );
  });

  it("prévision : factures à payer, flux prévus récurrents, alerte sous le seuil, chiffres traçables", async () => {
    await savePlanItem(A.ctx, null, {
      establishmentId: est,
      label: "Loyer",
      category: "loyer",
      direction: "out",
      amount: "2500",
      startDate: "2026-12-10",
      recurrence: "monthly",
    });
    await savePlanItem(A.ctx, null, {
      establishmentId: est,
      label: "Salaires",
      category: "salaires",
      direction: "out",
      amount: "3000",
      startDate: "2026-12-28",
      recurrence: "monthly",
    });
    const t = await treasury(A.ctx, est, "2026-12-07", 30);
    if (!t.hasData) throw new Error("données attendues");
    expect(t.start).toBe("4757.90"); // 5074,40 − 316,50
    expect(t.invoices.map((i) => i.label)).toEqual(["Metro France · facture F-2"]); // F-2 de nouveau à payer (échéance 28/12)
    expect(t.figures.end.value).toBe("-1058.60"); // 4757,90 − 2500 − 316,50 − 3000
    expect(t.figures.end.status).toBe("forecast");
    expect(t.figures.balance.status).toBe("real_unvalidated");
    expect(t.breach?.date).toBe("2026-12-28");
    expect(t.low).toEqual({ date: "2026-12-28", balance: "-1058.60" });
    expect(t.salesNote).toMatch(/Pas assez d'historique/);
    await setInvoicePaid(A.ctx, inv2, "2026-12-06");
    const t2 = await treasury(A.ctx, est, "2026-12-07", 30);
    expect(t2.hasData && t2.invoices.length).toBe(0);
    await expect(treasury({ ...A.ctx, role: "staff" }, est, "2026-12-07", 30)).rejects.toThrow(PermissionDeniedError);
  });

  it("centre de commande : tuiles calculées par les modules, selon les droits", async () => {
    const t = await treasury(A.ctx, est, "2026-12-07", 30, { includeSales: false });
    const tiles = await dashboardTiles(A.ctx, [est], est, "2026-12-07");
    expect(t.hasData).toBe(true);
    expect(tiles.bank).toMatchObject({ balance: t.hasData ? t.start : null, covered: 1, total: 1 });
    expect(tiles.bookings).toMatchObject({ count: 0, covers: 0, withServices: 0 });
    expect(tiles.reviews).toEqual({ average: null, count: 0, unanswered: 0, lateNegative: 0 });
    const staff = await dashboardTiles({ ...A.ctx, role: "staff" }, [est], est, "2026-12-07");
    expect(staff.bank).toBeNull();
    const none = await dashboardTiles(A.ctx, [], "all", "2026-12-07");
    expect(none).toEqual({ activity: null, bank: null, bookings: null, reviews: null });
  });

  it("relevé en retard : ventes, achats et salaires gardent leur rythme (C19-120)", async () => {
    const co = await createCompany(B.ctx, { legalName: "Relevé en retard SAS" });
    const e = (await createEstablishment(B.ctx, { companyId: co.id, name: "En retard" })).id;
    await createDefaultRules(B.ctx);
    const account = await saveAccount(B.ctx, null, {
      establishmentId: e,
      name: "Compte",
      openingBalance: "10000",
      openingDate: "2026-08-01",
    });
    const fr = (d: string) => d.split("-").reverse().join("/");
    const rows: string[] = [];
    // 100 € de cartes par jour du 1er août au 20 novembre, salaires le 28 ; relevé suivant pas encore importé.
    for (let d = "2026-08-01"; d <= "2026-11-20"; d = addDays(d, 1)) {
      rows.push(`${fr(d)};REMISE CARTE ${d.replaceAll("-", "")};100,00;`);
      if (d.endsWith("-28")) rows.push(`${fr(d)};VIR SALAIRES;-900,00;`);
    }
    expect((await importStatement(B.ctx, { accountId: account.id, fileName: "r.csv", content: csv(rows) })).ok).toBe(
      true,
    );
    const t = await treasury(B.ctx, e, "2026-12-10", 30);
    if (!t.hasData) throw new Error("données attendues");
    expect(t.salesTotal).toBe("3000.00"); // 30 jours × 100 €
    expect(t.salesNote).toContain("Dernière opération lue le 20/11/2026.");
    // Novembre pas lu : août à octobre servent de repère, les salaires de décembre sont comptés.
    expect(t.habitualTotal).toBe("-900.00");
    expect(t.missingOutflows).not.toContain("Salaires");
  });
});
