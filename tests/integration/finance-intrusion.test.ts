/**
 * Essai d'intrusion des écritures Finance, Ventes et Banque (audit 360°, chantier 19, tour 63). Trois attaquants :
 * le propriétaire d'un autre compte, un gérant limité à un autre restaurant du même compte, et un compte en lecture seule.
 * Chacun rejoue chaque écriture avec les vrais identifiants de la victime. Attendu : un refus clair, jamais une panne de la
 * base, et aucune ligne de la victime changée. Données fictives ; aucun appel à Pennylane ni à Cashpad (l'accès au réseau
 * est remplacé par une fonction qui note tout appel).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool, db, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { seal } from "@/lib/auth/secret-box";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import * as banqueComptes from "@/lib/services/finance/bank";
import * as banqueMouvements from "@/lib/services/finance/bank-mouvements";
import * as banqueReleves from "@/lib/services/finance/bank-releves";
import * as banqueTresorerie from "@/lib/services/finance/bank-tresorerie";
import { operationDetail } from "@/lib/services/finance/bank-operations";
import { applyBudgetFromHistory, saveBudget } from "@/lib/services/finance/budget";
import { saveCashSettings } from "@/lib/services/finance/cash-position";
import { disconnectCashpad, syncCashpad } from "@/lib/services/finance/cashpad";
import * as expenses from "@/lib/services/finance/expenses";
import { createForecastEvent, deleteForecastEvent } from "@/lib/services/finance/forecast-calendar";
import { invoiceFile } from "@/lib/services/finance/invoice-detail";
import { setPayDecision } from "@/lib/services/finance/payables";
import { disconnectPennylane, savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import { syncPennylane } from "@/lib/services/finance/pennylane";
import { setPennylaneCategoryTarget } from "@/lib/services/finance/pennylane-categories";
import { decidePennylaneMatch, undoPennylaneMatch } from "@/lib/services/finance/pennylane-matches";
import * as ecrituresFactures from "@/lib/services/finance/pennylane-write";
import * as ecrituresBanque from "@/lib/services/finance/pennylane-write-banque";
import * as ecrituresCommandes from "@/lib/services/finance/pennylane-write-commandes";
import * as ecrituresCreation from "@/lib/services/finance/pennylane-write-creation";
import * as ecrituresVentes from "@/lib/services/finance/pennylane-write-ventes";
import { closePeriod, reopenPeriod } from "@/lib/services/finance/period-close";
import { resetCorporateTaxSettings } from "@/lib/services/finance/profit";
import { importSalesFile, revertImport } from "@/lib/services/finance/sales";
import { deleteImportProfile } from "@/lib/services/finance/sales-import-profiles";
import * as sales from "@/lib/services/finance/sales-settings";
import { requestExport } from "@/lib/services/finance/accounting-ledger";
import { saveFeeRule, setFeeRuleArchived } from "@/lib/services/purchasing/fee-rules";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { setPaymentNoticesEnabled, setSupplierPaymentNotice } from "@/lib/services/purchasing/supplier-payment-notices";
import { createPayrollBonus, deletePayrollBonus } from "@/lib/services/team/payroll-bonuses";
import { deletePayrollParameterVersion, savePayrollParameters } from "@/lib/services/team/payroll-cost";
import { setServerLink } from "@/lib/services/team/server-productivity";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Banque et écritures Pennylane sont rangées en plusieurs fichiers : on les relit ici d'un bloc. */
const bank = { ...banqueComptes, ...banqueMouvements, ...banqueReleves, ...banqueTresorerie };
const write = {
  ...ecrituresFactures,
  ...ecrituresBanque,
  ...ecrituresCommandes,
  ...ecrituresCreation,
  ...ecrituresVentes,
};

let V: Awaited<ReturnType<typeof makeTenant>>;
let attackers: { nom: string; ctx: AccessContext }[];
const id = {} as Record<
  | "est"
  | "company"
  | "account"
  | "import"
  | "tx"
  | "rule"
  | "plan"
  | "expense"
  | "event"
  | "supplier"
  | "invoice"
  | "record"
  | "bankRecord"
  | "batch"
  | "profile"
  | "family"
  | "period"
  | "fee"
  | "employee"
  | "bonus"
  | "params",
  string
>;
const network: string[] = [];
const fetcher = (async (url: unknown) => {
  network.push(String(url));
  return new Response("{}", { status: 200 });
}) as never;

/** Contenu de toutes les tables du compte visé, hors journal d'audit. */
async function snapshot() {
  const { rows } = await pool.query<{ t: string }>(
    `SELECT table_name AS t FROM information_schema.columns JOIN information_schema.tables USING (table_schema, table_name)
     WHERE table_schema = 'public' AND column_name = 'organization_id' AND table_type = 'BASE TABLE'
       AND table_name NOT IN ('audit_logs') ORDER BY 1`,
  );
  const out: Record<string, string> = {};
  for (const { t } of rows) {
    const r = await pool.query<{ h: string }>(
      `SELECT count(*) || ':' || coalesce(md5(string_agg(x::text, '|' ORDER BY x::text)), '') AS h FROM "${t}" x WHERE organization_id = $1`,
      [V.ctx.organizationId],
    );
    out[t] = r.rows[0]!.h;
  }
  return out;
}

const expense = (est: string) =>
  ({
    establishmentId: est,
    category: "rent",
    label: "Loyer fictif",
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    amountHt: "1000",
    vatRate: "0",
    dataStatus: "real_unvalidated",
    recurrence: "none",
  }) as never;
const fee = (est: string) =>
  ({
    establishmentId: est,
    kind: "plateforme",
    label: "Livraison fictive",
    ratePct: "20",
    basis: "ttc",
    matchChannel: "livraison",
    validFrom: "2026-01-01",
  }) as never;
const account = (est: string) => ({
  establishmentId: est,
  name: "Compte courant",
  openingBalance: "100",
  openingDate: "2026-11-01",
  alertThreshold: "0",
});
const plan = (est: string) =>
  ({
    establishmentId: est,
    label: "Loyer prévu",
    category: "loyer",
    direction: "out",
    amount: "500",
    startDate: "2026-12-05",
    recurrence: "monthly",
  }) as never;

beforeAll(async () => {
  await resetTestDatabase();
  V = await makeTenant("Victime");
  const autre = await makeTenant("Pirate");
  id.company = (await createCompany(V.ctx, { legalName: "Victime SAS" })).id;
  id.est = (await createEstablishment(V.ctx, { companyId: id.company, name: "Le Coffre" })).id;
  const voisin = (await createEstablishment(V.ctx, { companyId: id.company, name: "Le Voisin" })).id;
  attackers = [
    { nom: "propriétaire d'un autre compte", ctx: autre.ctx },
    { nom: "gérant limité au restaurant voisin", ctx: { ...V.ctx, role: "manager", establishmentIds: [voisin] } },
    { nom: "direction limitée au restaurant voisin", ctx: { ...V.ctx, establishmentIds: [voisin] } },
    { nom: "lecture seule", ctx: { ...V.ctx, role: "viewer" } },
  ];
  const org = V.ctx.organizationId,
    c = V.ctx;
  id.account = (await bank.saveAccount(c, null, account(id.est))).id;
  const releve = await bank.importStatement(c, {
    accountId: id.account,
    fileName: "releve.csv",
    content: "Date;Libellé;Montant\n05/11/2026;VIR FOURNISSEUR FICTIF;-120,00\n",
  });
  expect(releve.ok).toBe(true);
  id.tx = (await db.select().from(schema.bankTransactions))[0]!.id;
  id.import = (await db.select().from(schema.bankImports))[0]!.id;
  id.rule = (await bank.addRule(c, { keyword: "FICTIF", direction: "out", category: "loyer" })).rule.id;
  await bank.savePlanItem(c, null, plan(id.est));
  id.plan = (await db.select().from(schema.cashPlanItems))[0]!.id;
  await expenses.createExpense(c, expense(id.est));
  id.expense = (await db.select().from(schema.expenseEntries))[0]!.id;
  id.event = (
    await createForecastEvent(c, {
      label: "Fête fictive",
      establishmentId: id.est,
      fromDay: "2026-12-10",
      toDay: "2026-12-10",
      impactPct: "10",
    } as never)
  ).id;
  id.supplier = (await createSupplier(c, { name: "Fournisseur fictif" })).id;
  id.invoice = (
    await createInvoice(c, {
      establishmentId: id.est,
      supplierId: id.supplier,
      invoiceNumber: "F-1",
      invoiceDate: "2026-11-04",
      lines: [{ label: "Lait", category: "food", quantity: "10", unit: "L", unitPriceHt: "1", vatRate: "5,5" }],
    })
  ).id;
  const rec = (kind: string, externalId: string) =>
    db
      .insert(schema.pennylaneRecords)
      .values({
        organizationId: org,
        establishmentId: id.est,
        kind,
        externalId,
        date: "2026-11-04",
        label: "Facture fictive",
        amount: "10.55",
      } as never)
      .returning({ id: schema.pennylaneRecords.id })
      .then((r) => r[0]!.id);
  id.record = await rec("supplier_invoice", "991");
  id.bankRecord = await rec("transaction", "992");
  await db.insert(schema.pennylaneMatchDecisions).values({
    organizationId: org,
    establishmentId: id.est,
    pennylaneRecordId: id.record,
    purchaseInvoiceId: id.invoice,
    decision: "distinct",
    decidedBy: c.userId,
  });
  await db.insert(schema.integrationConnections).values(
    ["pennylane", "cashpad"].map((provider) => ({
      organizationId: org,
      establishmentId: id.est,
      provider,
      status: "connected",
      secretEnc: seal("jeton-fictif-de-test"),
      publicConfig: {},
    })) as never,
  );
  const imp = await importSalesFile(c, {
    establishmentId: id.est,
    fileName: "v.csv",
    content: "date;reference;categorie;montant_ttc;taux_tva;couverts\n2026-11-03;T1;Cuisine;110,00;10;2\n",
    today: "2026-12-01",
  } as never);
  expect(imp.ok).toBe(true);
  id.batch = (await db.select().from(schema.salesImportBatches))[0]!.id;
  id.profile = (
    await db
      .insert(schema.salesImportProfiles)
      .values({
        organizationId: org,
        name: "Caisse fictive",
        headerSignature: "abc",
        headers: ["a"],
        createdBy: c.userId,
        mapping: {},
      } as never)
      .returning({ id: schema.salesImportProfiles.id })
  )[0]!.id;
  id.family = await sales.saveFamily(c, { name: "Famille fictive" });
  id.period = await sales.saveServicePeriod(c, id.est, { name: "Midi", start: "11:00", end: "15:00" });
  await saveFeeRule(c, null, fee(id.est));
  id.fee = (await db.select().from(schema.establishmentFeeRules))[0]!.id;
  id.employee = (
    await createEmployee(c, { establishmentId: id.est, team: "Salle", firstName: "Lou", birthName: "Fictif" })
  ).id;
  await createPayrollBonus(c, {
    establishmentId: id.est,
    employeeId: id.employee,
    date: "2026-12-02",
    label: "Prime fictive",
    amountGross: "100",
  });
  id.bonus = (await db.select().from(schema.payrollBonuses))[0]!.id;
  await savePayrollParameters(c, {
    establishmentId: id.est,
    effectiveFrom: "2026-12-01",
    employerChargePct: "30",
  } as never);
  id.params = (await db.select().from(schema.payrollParameters))[0]!.id;
  await closePeriod(c, { establishmentId: id.est, month: "2026-10", today: "2026-12-01" });
});
afterAll(async () => {
  await pool.end();
});

/** Toutes les écritures, avec les identifiants de la victime (ou ceux donnés, pour l'essai des identifiants abîmés). */
const attacks = (c: AccessContext, x: typeof id = id): Record<string, () => Promise<unknown>> => ({
  "compte bancaire modifié": () => bank.saveAccount(c, x.account, account(x.est)),
  "compte bancaire créé": () => bank.saveAccount(c, null, account(x.est)),
  "compte archivé": () => bank.setAccountArchived(c, x.account, true),
  "compte supprimé": () => bank.deleteAccount(c, x.account),
  "relevé importé": () =>
    bank.importStatement(c, {
      accountId: x.account,
      fileName: "x.csv",
      content: "Date;Libellé;Montant\n06/11/2026;PIRATE;-1,00\n",
    }),
  "relevé supprimé": () => bank.deleteImport(c, x.import),
  "opération classée": () => bank.setCategory(c, x.tx, "loyer", "note"),
  "opération rapprochée": () => bank.matchInvoice(c, x.tx, x.invoice),
  "rapprochement retiré": () => bank.unmatchInvoice(c, x.tx),
  "facture marquée payée": () => bank.setInvoicePaid(c, x.invoice, "2026-11-20"),
  "règle de banque retirée": () => bank.removeRule(c, x.rule),
  "flux prévu modifié": () => bank.savePlanItem(c, x.plan, plan(x.est)),
  "flux prévu retiré": () => bank.archivePlanItem(c, x.plan),
  "réglages de trésorerie": () =>
    saveCashSettings(c, x.est, { vatRegime: "monthly", vatDueDay: "19", alertThreshold: "5" } as never),
  "détail d'une opération": () => operationDetail(c, x.bankRecord, undefined, fetcher),
  "charge créée": () => expenses.createExpense(c, expense(x.est)),
  "charge supprimée": () => expenses.deleteExpense(c, { id: x.expense, reason: "pirate" }),
  "charge arrêtée": () => expenses.stopExpense(c, { id: x.expense, lastDay: "2026-11-10" }),
  "double comptage tranché": () =>
    expenses.setDoubleCountDecision(c, { id: x.expense, decision: "exclude" as never, reason: "pirate" }),
  "événement créé": () =>
    createForecastEvent(c, { label: "Pirate", establishmentId: x.est, fromDay: "2026-12-11", impactPct: "5" } as never),
  "événement supprimé": () => deleteForecastEvent(c, x.event),
  "budget enregistré": () => saveBudget(c, { establishmentId: x.est, month: "2026-12", revenueHt: "1000" } as never),
  "budget depuis l'historique": () =>
    applyBudgetFromHistory(c, {
      establishmentId: x.est,
      month: "2026-12",
      basis: "n1" as never,
      growthPct: "1",
      today: "2026-11-29",
    }),
  "paiement bloqué": () => setPayDecision(c, x.record, "hold", "pirate"),
  "facture liée": () => decidePennylaneMatch(c, { recordId: x.record, purchaseInvoiceId: x.invoice, decision: "same" }),
  "lien retiré": () => undoPennylaneMatch(c, x.record),
  "mois clôturé": () => closePeriod(c, { establishmentId: x.est, month: "2026-11", today: "2026-12-20" }),
  "mois rouvert": () => reopenPeriod(c, { establishmentId: x.est, month: "2026-10", reason: "pirate" }),
  "impôt remis à zéro": () => resetCorporateTaxSettings(c, x.company),
  "import de ventes retiré": () => revertImport(c, x.batch, "pirate"),
  "ventes importées": () =>
    importSalesFile(c, { establishmentId: x.est, fileName: "p.csv", content: "date\n", today: "2026-12-01" } as never),
  "profil d'import oublié": () => deleteImportProfile(c, x.profile),
  "famille archivée": () => sales.archiveFamily(c, x.family),
  "famille renommée": () => sales.saveFamily(c, { id: x.family, name: "Pirate" }),
  "service supprimé": () => sales.deleteServicePeriod(c, x.est, x.period),
  "service modifié": () => sales.saveServicePeriod(c, x.est, { id: x.period, name: "P", start: "01:00", end: "02:00" }),
  "commission modifiée": () => saveFeeRule(c, x.fee, fee(x.est)),
  "commission archivée": () => setFeeRuleArchived(c, x.fee, true),
  "avis de paiement d'un fournisseur": () => setSupplierPaymentNotice(c, x.supplier, true),
  "prime créée": () =>
    createPayrollBonus(c, {
      establishmentId: x.est,
      employeeId: x.employee,
      date: "2026-12-03",
      label: "Pirate",
      amountGross: "9",
    }),
  "prime supprimée": () => deletePayrollBonus(c, { id: x.bonus, reason: "pirate" }),
  "taux de charges modifié": () =>
    savePayrollParameters(c, { establishmentId: x.est, effectiveFrom: "2026-12-01", employerChargePct: "1" } as never),
  "taux de charges supprimé": () => deletePayrollParameterVersion(c, { id: x.params, reason: "pirate" }),
  "serveur relié": () => setServerLink(c, { establishmentId: x.est, serverLabel: "Lou", employeeId: x.employee }),
  "Pennylane déconnecté": () => disconnectPennylane(c, x.est),
  "clé Pennylane remplacée": () => savePennylaneToken(c, x.est, "p".repeat(43), undefined, fetcher),
  "Pennylane relu": () => syncPennylane(c, x.est, undefined, fetcher),
  "export comptable": () => requestExport(c, x.est, "fec", "2026-01-01", "2026-11-30", undefined, fetcher),
  "fichier de facture": () => invoiceFile(c, x.record, undefined, fetcher, fetcher),
  "facture payée dans Pennylane": () => write.markPaidInPennylane(c, x.record, undefined, fetcher),
  "facture à payer dans Pennylane": () => write.markToBePaidInPennylane(c, x.record, undefined, fetcher),
  "facture validée dans Pennylane": () => write.validateAccountingInPennylane(c, x.record, undefined, fetcher),
  "facture classée dans Pennylane": () =>
    write.categorizeInPennylane(c, x.record, { id: "1", label: "x", groupId: null }, undefined, fetcher),
  "opération justifiée dans Pennylane": () =>
    write.matchInvoiceToTransaction(c, x.bankRecord, x.record, undefined, fetcher),
  "Cashpad déconnecté": () => disconnectCashpad(c, x.est),
  "Cashpad relu": () => syncCashpad(c, x.est, undefined, fetcher),
});

/** Écritures dont la personne a le droit dans son propre restaurant : rien à refuser quand celui-ci est le bon. */
const OWN_WRITES = [
  "compte bancaire créé",
  "réglages de trésorerie",
  "charge créée",
  "événement créé",
  "budget enregistré",
  "budget depuis l'historique",
  "mois clôturé",
  "mois rouvert",
  "impôt remis à zéro",
  "ventes importées",
  "taux de charges modifié",
  "Pennylane déconnecté",
  "clé Pennylane remplacée",
  "Pennylane relu",
  "export comptable",
  "Cashpad déconnecté",
  "Cashpad relu",
];
/** Sans identifiant, « modifier » veut dire « créer » : permis aussi dans son propre restaurant. */
const CREATES_WITHOUT_ID = ["compte bancaire modifié", "flux prévu modifié", "service modifié", "commission modifiée"];
const needsId = (nom: string, value: string, goodRestaurant: boolean) => {
  if (goodRestaurant && OWN_WRITES.includes(nom)) return false;
  if (value !== "") return true;
  return !["famille renommée", "événement créé", ...(goodRestaurant ? CREATES_WITHOUT_ID : [])].includes(nom);
};

/** « refus » (droit ou introuvable), sinon ce qui s'est passé. Une lecture sans résultat (null) ne livre rien : refus aussi. */
async function outcome(run: () => Promise<unknown>) {
  try {
    const r = await run();
    return r === null ? "refus" : `ACCEPTÉ ${JSON.stringify(r)?.slice(0, 120)}`;
  } catch (e) {
    const err = e as Error & { code?: string };
    if (/PermissionDenied|SharedSetting/.test(err.name) || err.code === "introuvable") return "refus";
    return /introuvable|inconnue?|aucune décision|tous (?:vos|les) établissements/i.test(err.message)
      ? "refus"
      : `${err.name} : ${JSON.stringify(err.message.slice(0, 160))}`;
  }
}

describe("Essai d'intrusion Finance", () => {
  it("aucun des quatre attaquants n'écrit ni ne lit chez la victime", { timeout: 60_000 }, async () => {
    const before = await snapshot();
    const passed: string[] = [];
    for (const a of attackers)
      for (const [nom, run] of Object.entries(attacks(a.ctx))) {
        // La lecture seule voit les opérations et les factures de son restaurant : c'est son droit.
        if (a.nom === "lecture seule" && ["détail d'une opération", "fichier de facture"].includes(nom)) continue;
        const o = await outcome(run);
        if (o !== "refus") passed.push(`${a.nom} › ${nom} : ${o}`);
      }
    expect(passed).toEqual([]);
    expect(await snapshot()).toEqual(before);
    expect(network).toEqual([]);
  });

  it("réglages communs au compte : refusés à qui ne voit qu'un restaurant", async () => {
    const before = await snapshot();
    const passed: string[] = [];
    for (const { nom, ctx } of attackers.slice(1))
      for (const [what, run] of Object.entries({
        "avis de paiement": () => setPaymentNoticesEnabled(ctx, true),
        "catégorie Pennylane": () => setPennylaneCategoryTarget(ctx, { label: "Achats", target: "food" }),
        "règle de banque reclassée": () =>
          bank.addRule(ctx, { keyword: "FICTIF", direction: "out", category: "salaires" }),
      })) {
        const o = await outcome(run);
        if (o !== "refus") passed.push(`${nom} › ${what} : ${o}`);
      }
    expect(passed).toEqual([]);
    expect(await snapshot()).toEqual(before);
  });

  it(
    "identifiants inventés ou abîmés, même pour la direction : un refus clair, jamais une panne",
    { timeout: 60_000 },
    async () => {
      const before = await snapshot();
      const broken: string[] = [];
      // Deux passages : tout est faux, puis le restaurant est le bon et tout le reste est faux.
      for (const kept of [{}, { est: id.est, company: id.company }])
        for (const value of [randomUUID(), "abc", "' OR 1=1 --", "", "../../etc/passwd", "\u0000"]) {
          const x = { ...Object.fromEntries(Object.keys(id).map((k) => [k, value])), ...kept } as typeof id;
          for (const [nom, run] of Object.entries(attacks(V.ctx, x))) {
            // Sans identifiant, ce sont des créations permises : famille, compte, événement du groupe entier.
            if (!needsId(nom, value, "est" in kept)) continue;
            const o = await outcome(run);
            if (o !== "refus" && !o.startsWith("ZodError"))
              broken.push(
                `${JSON.stringify(value).slice(0, 12)}${"est" in kept ? " (bon restaurant)" : ""} › ${nom} : ${o}`,
              );
          }
        }
      expect(broken).toEqual([]);
      expect(await snapshot()).toEqual(before);
      expect(network).toEqual([]);
    },
  );
});
