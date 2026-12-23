import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createDefaultRules } from "@/lib/services/finance/bank";
import { importSalesFile } from "@/lib/services/finance/sales";
import { disconnectPennylane, savePennylaneToken } from "@/lib/services/finance/pennylane";
import {
  cashAlertsOf,
  cashPosition,
  getCashSettings,
  saveCashSettings,
  treasuryAlerts,
} from "@/lib/services/finance/cash-position";
import { listAlerts } from "@/lib/services/core/alerts";
import { setPayDecision } from "@/lib/services/finance/payables";
import { and, eq } from "drizzle-orm";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { Fetcher } from "@/lib/pennylane/client";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TODAY = "2026-11-30";
const TOKEN = "pl_tresorerie_0123456789abcdef";
const res = (status: number, body: unknown): Awaited<ReturnType<Fetcher>> => ({
  status,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});
const list = (items: unknown[]) => res(200, { has_more: false, next_cursor: null, items });
const calls: string[] = [];
const fake: Fetcher = async (url) => {
  const path = new URL(url).pathname.replace(/^.*\/v2/, "");
  calls.push(path);
  if (path === "/me") return res(200, { company: { id: 1, name: "Trésor SAS" }, user: { first_name: "T" } });
  if (path === "/bank_accounts")
    return list([
      { id: 31, name: "Compte pro", currency: "EUR", balance: "10000.00" },
      { id: 32, name: "Compte USD", currency: "USD", balance: "50.00" },
    ]);
  if (path === "/transactions")
    return list([
      {
        id: 1,
        date: "2026-11-27",
        label: "REMISE CARTE 26/11",
        amount: "1000.00",
        bank_account: { id: 31 },
        categories: [],
      },
      {
        id: 2,
        date: "2026-11-20",
        label: "PRLV METRO F-77",
        amount: "-300.00",
        bank_account: { id: 31 },
        categories: [],
      },
      {
        id: 3,
        date: "2026-11-15",
        label: "PRLV 0042",
        amount: "-500.00",
        bank_account: { id: 31 },
        categories: [{ id: 9, label: "Charges sociales" }],
      },
      {
        id: 4,
        date: "2026-11-10",
        label: "VIR PRIVATISATION C-1",
        amount: "2400.00",
        bank_account: { id: 31 },
        categories: [],
      },
      { id: 5, date: "2026-11-09", label: "DIVERS XYZ", amount: "-12.00", bank_account: { id: 31 }, categories: [] },
    ]);
  if (path === "/supplier_invoices")
    return list([
      {
        id: 77,
        invoice_number: "F-77",
        label: "Metro F-77",
        date: "2026-11-18",
        amount: "300.00",
        currency_amount_before_tax: "250.00",
        remaining_amount_with_tax: "0.00",
        paid: true,
        payment_status: "fully_paid",
        currency: "EUR",
      },
      {
        id: 80,
        invoice_number: "F-80",
        label: "Metro F-80",
        date: "2026-11-25",
        deadline: "2026-12-10",
        amount: "600.00",
        currency_amount_before_tax: "500.00",
        remaining_amount_with_tax: "600.00",
        paid: false,
        payment_status: "to_be_paid",
        currency: "EUR",
      },
      {
        id: 81,
        invoice_number: "F-81",
        label: "Primeur F-81",
        date: "2026-11-05",
        deadline: "2026-11-20",
        amount: "120.00",
        currency_amount_before_tax: "100.00",
        remaining_amount_with_tax: "120.00",
        paid: false,
        payment_status: "to_be_paid",
        currency: "EUR",
      },
    ]);
  if (path === "/customer_invoices")
    return list([
      {
        id: 1,
        invoice_number: "C-1",
        label: "Privatisation",
        date: "2026-11-05",
        deadline: "2026-11-15",
        amount: "2400.00",
        currency_amount_before_tax: "2000.00",
        remaining_amount_with_tax: "0.00",
        paid: true,
        status: "paid",
        currency: "EUR",
      },
      {
        id: 2,
        invoice_number: "C-2",
        label: "Séminaire",
        date: "2026-11-10",
        deadline: "2026-11-25",
        amount: "1200.00",
        currency_amount_before_tax: "1000.00",
        remaining_amount_with_tax: "1200.00",
        paid: false,
        status: "late",
        currency: "EUR",
      },
      {
        id: 3,
        invoice_number: "C-3",
        label: "Brouillon",
        date: "2026-11-12",
        amount: "999.00",
        currency_amount_before_tax: "999.00",
        paid: false,
        status: "draft",
        currency: "EUR",
      },
    ]);
  return res(404, {});
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tresor");
  B = await makeTenant("Intrus");
  const co = await createCompany(A.ctx, { legalName: "Trésor SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Comptoir" })).id;
  await createDefaultRules(A.ctx);
  const sales = await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "caisse.csv",
    today: TODAY,
    content: [
      "date;reference;categorie;montant_ttc;taux_tva;couverts;mode_paiement",
      "2026-11-26;T1;Cuisine;1000,00;10;20;CB",
    ].join("\n"),
  });
  expect(sales.ok).toBe(true);
});
afterAll(async () => {
  await pool.end();
});

describe("trésorerie automatique depuis Pennylane", () => {
  it("sans Pennylane ni compte : solde « Donnée manquante », jamais 0", async () => {
    const p = await cashPosition(A.ctx, est, TODAY, 30);
    expect(p.connected).toBe(false);
    expect(p.figures.balance).toMatchObject({ value: null, status: "missing" });
    expect(p.figures.end.value).toBeNull();
  });

  it("ventes importées sans mode de paiement : la note dit que les encaissements futurs ne sont pas comptés", async () => {
    const co = await createCompany(B.ctx, { legalName: "Sans paiement SAS" });
    const e = (await createEstablishment(B.ctx, { companyId: co.id, name: "Sans paiement" })).id;
    const r = await importSalesFile(B.ctx, {
      establishmentId: e,
      fileName: "ventes.csv",
      today: TODAY,
      content: [
        "date;reference;categorie;montant_ttc;taux_tva;couverts",
        "2026-10-10;T1;Cuisine;1000,00;10;20",
        "2026-11-20;T2;Cuisine;1000,00;10;20",
      ].join("\n"),
    });
    expect(r.ok).toBe(true);
    const p = await cashPosition(B.ctx, e, TODAY, 30);
    expect(p.salesTotal).toBeNull();
    expect(p.salesNote).toMatch(/ne disent pas comment elles ont été payées/);
  });

  it("droits : un autre client n'accède ni à la position ni aux réglages", async () => {
    await expect(cashPosition(B.ctx, est, TODAY, 30)).rejects.toThrow(PermissionDeniedError);
    await expect(saveCashSettings(B.ctx, est, { vatRegime: "monthly", vatDueDay: "19" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(
      saveCashSettings({ ...A.ctx, role: "staff" }, est, { vatRegime: "monthly", vatDueDay: "19" }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(saveCashSettings(A.ctx, est, { vatRegime: "monthly" })).rejects.toThrow(/jour d'échéance/);
  });

  it("solde, classement, rapprochements, échéancier, TVA et prévision calculés seuls après la synchronisation", async () => {
    calls.length = 0;
    const r = await savePennylaneToken(A.ctx, est, TOKEN, db, fake);
    expect(r.ok).toBe(true);
    expect(calls).toContain("/bank_accounts");
    await saveCashSettings(A.ctx, est, { vatRegime: "monthly", vatDueDay: "19", alertThreshold: "10 000" });
    expect(await getCashSettings(A.ctx, est)).toMatchObject({ vatRegime: "monthly", vatDueDay: 19 });

    const p = await cashPosition(A.ctx, est, TODAY, 30);
    expect(p.balanceSource).toBe("pennylane");
    expect(p.figures.balance).toMatchObject({ value: "10000.00", status: "real_unvalidated" });
    expect(p.figures.balance.warnings.join(" ")).toMatch(/devise étrangère/);

    const tx = new Map(p.txs.map((t) => [t.id, t]));
    expect(tx.get("1")).toMatchObject({
      category: "ventes_cb",
      match: { kind: "sales", confidence: "sure", date: "2026-11-26" },
    });
    expect(tx.get("2")).toMatchObject({
      category: "fournisseurs",
      categorySource: "invoice",
      match: { kind: "invoice", confidence: "sure", invoice: { number: "F-77" } },
    });
    expect(tx.get("3")).toMatchObject({ category: "charges_sociales", categorySource: "pennylane", match: null });
    expect(tx.get("4")).toMatchObject({
      match: { kind: "invoice", invoice: { number: "C-1", source: "pennylane_customer" } },
    });
    expect(tx.get("5")).toMatchObject({ category: null, match: null });
    expect(p.txStats).toEqual({ total: 5, classified: 4, matched: 3 });

    // Échéancier : F-81 en retard, F-80 au 10/12, C-2 client en retard, brouillon C-3 ignoré, TVA de novembre au 19/12.
    expect(p.due.map((d) => [d.kind, d.date, d.amount, d.overdue])).toEqual([
      ["fournisseur", "2026-11-20", "-120.00", true],
      ["client", "2026-11-25", "1200.00", true],
      ["fournisseur", "2026-12-10", "-600.00", false],
      ["tva", "2026-12-19", "-538.87", false],
    ]);
    // TVA : collectée 90,91 (caisse) + 400 + 200 (factures clients) − déductible 50 + 100 + 20, extrapolée sur 30 jours.
    expect(p.vat[0]).toMatchObject({ collected: "690.91", deductible: "170.00", partial: true, net: "538.87" });
    expect(p.figures.vat).toMatchObject({ value: "538.87", status: "estimated" });

    // Prévision : 10 000 − 120 + 1 200 (retards le premier jour) − 600 − 538,87.
    expect(p.figures.end).toMatchObject({ value: "9941.13", status: "forecast" });
    expect(p.breach?.date).toBe("2026-12-19");

    const alerts = cashAlertsOf(p, est);
    expect(alerts.map((a) => a.title)).toEqual([
      "Le Comptoir : trésorerie sous le seuil le 19/12/2026",
      "Le Comptoir : 1 facture(s) fournisseur en retard de paiement",
      "Le Comptoir : 1 facture(s) client non encaissée(s) après l'échéance",
    ]);
    expect(alerts[0]!.severity).toBe("warning");
    expect((await treasuryAlerts(A.ctx, [est], TODAY)).length).toBe(3);
    expect((await listAlerts(A.ctx, [est], TODAY)).filter((a) => a.kind === "tresorerie").length).toBe(3);
    expect(await treasuryAlerts(B.ctx, [], TODAY)).toEqual([]);

    // Horizon 90 jours : la TVA de décembre (échéance 19/01) et de janvier (19/02) entrent ; celle de décembre n'est pas encore estimable.
    const p90 = await cashPosition(A.ctx, est, TODAY, 90);
    expect(p90.vat.map((v) => v.dueDate)).toEqual(["2026-12-19", "2027-01-19", "2027-02-19"]);
    expect(p90.vat[1]!.net).toBeNull();
  });

  it("facture mise « En attente » dans À payer : hors prévision, comme l'onglet « En attente » de Pennylane", async () => {
    const R = schema.pennylaneRecords;
    const [f80] = await db
      .select({ id: R.id })
      .from(R)
      .where(and(eq(R.organizationId, A.ctx.organizationId), eq(R.number, "F-80")));
    await setPayDecision(A.ctx, f80!.id, "hold", "En attente dans Pennylane");
    const p = await cashPosition(A.ctx, est, TODAY, 30);
    expect(p.due.map((d) => d.date)).not.toContain("2026-12-10");
    await setPayDecision(A.ctx, f80!.id, "pay", null);
    const back = await cashPosition(A.ctx, est, TODAY, 30);
    expect(back.due.map((d) => [d.kind, d.date])).toContainEqual(["fournisseur", "2026-12-10"]);
  });

  it("déconnexion : toutes les données Pennylane disparaissent de la trésorerie", async () => {
    await disconnectPennylane(A.ctx, est);
    const p = await cashPosition(A.ctx, est, TODAY, 30);
    expect(p.connected).toBe(false);
    expect(p.txs).toEqual([]);
    expect(p.figures.balance.value).toBeNull();
  });
});
