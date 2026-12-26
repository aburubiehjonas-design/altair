import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createDefaultRules } from "@/lib/services/finance/bank";
import { savePlanItem } from "@/lib/services/finance/bank-tresorerie";
import { createExpense } from "@/lib/services/finance/expenses";
import { addDays } from "@/lib/reservations/rules";
import { importSalesFile } from "@/lib/services/finance/sales";
import { disconnectPennylane, savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import { cashPosition, getCashSettings, saveCashSettings } from "@/lib/services/finance/cash-position";
import { cashAlertsOf, treasuryAlerts } from "@/lib/services/finance/cash-position-alertes";
import { listAlerts } from "@/lib/services/core/alerts";
import { runTreasuryReminders } from "@/lib/services/finance/treasury-reminders";
import { homeTodo } from "@/lib/services/steering/home-todo";
import { setPayDecision } from "@/lib/services/finance/payables";
import { and, eq, isNull } from "drizzle-orm";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { Fetcher } from "@/lib/pennylane/client";
import { repondre } from "@/lib/services/steering/ialtair";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { valeur } from "@/lib/ialtair/reponse";
import { accesArrete, makeTenant, resetTestDatabase } from "./helpers";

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
    // Un jour sans régime disparaissait sans un mot (C19-235) ; retirer le régime sans toucher au jour reste permis.
    await expect(saveCashSettings(A.ctx, est, { vatRegime: "", vatDueDay: "19" })).rejects.toThrow(
      /Choisissez aussi la déclaration de TVA/,
    );
    await saveCashSettings(A.ctx, est, { vatRegime: "", vatDueDay: "19" }, undefined, new Set(["vatDueDay"]));
    expect(await getCashSettings(A.ctx, est)).toMatchObject({ vatRegime: null, vatDueDay: null });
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

    // IA.LTAIR donne le même solde et la même prévision que la page (contre-audit du 23/12/2026).
    const vue = { view: viewOf({ modulePacks: PACKS.map((x) => x.code) }), isDemo: false };
    const poser = (q: string) => repondre(A.ctx, q, vue, null, new Date(`${TODAY}T11:00:00Z`));
    const b = (await poser("combien ai-je en banque ?")).blocs[0]!;
    expect(b.texte).toBe(
      `${valeur(p.figures.balance)} en banque. Solde prévu dans 30 jours : ${valeur(p.figures.end)}.`,
    );
    const finDeMois = (await poser("combien il me reste en banque le 15 décembre")).blocs[0]!;
    const le15 = p.series.find((j) => j.date === "2026-12-15")!.balance;
    expect(finDeMois.texte).toContain(`Solde prévu le 15/12/2026 : ${valeur({ ...p.figures.end, value: le15 })}`);
    // « Dans 30 jours » est le chiffre de la page, pas celui d'un jour plus loin (C19-163).
    expect((await poser("quel sera mon solde dans 30 jours ?")).blocs[0]!.texte).toBe(b.texte);
    const a = (await poser("y a-t-il des anomalies dans mes chiffres ?")).blocs[0]!;
    expect(a.constats!.some((c) => /trésorerie tendue/.test(c.titre))).toBe(p.breach !== null);

    // Sans salaires connus, aucune durée n'est inventée (C19-174).
    const tenir = (await poser("combien de temps je peux tenir sans vendre ?")).blocs[0]!;
    expect(tenir.texte).toContain("durée inconnue, il manque des charges ou des salaires");
    expect(tenir.texte).toContain("en banque");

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
      "Le Comptoir : 1 facture fournisseur en retard de paiement",
      "Le Comptoir : 1 facture client non encaissée après l'échéance",
    ]);
    expect(alerts[0]!.severity).toBe("warning");
    expect((await treasuryAlerts(A.ctx, [est], TODAY)).length).toBe(3);
    expect((await listAlerts(A.ctx, [est], TODAY)).filter((a) => a.kind === "tresorerie").length).toBe(3);
    expect(await treasuryAlerts(B.ctx, [], TODAY)).toEqual([]);

    // Horizon 90 jours : la TVA de décembre (échéance 19/01) et de janvier (19/02) entrent, au rythme de novembre (C19-003) :
    // 538,87 ÷ 30 × 31 = 556,83.
    const p90 = await cashPosition(A.ctx, est, TODAY, 90);
    expect(p90.vat.map((v) => v.dueDate)).toEqual(["2026-12-19", "2027-01-19", "2027-02-19"]);
    expect(p90.vat.map((v) => v.net)).toEqual(["538.87", "556.83", "556.83"]);
    expect(p90.vat[1]).toMatchObject({ collected: null, deductible: null });
    expect(p90.vat[1]!.warnings).toHaveLength(1);
  });

  it("alertes envoyées aux personnes qui gèrent la banque : une seule fois, sans montant (C16-114)", async () => {
    const N = schema.notifications;
    const bell = () =>
      db
        .select()
        .from(N)
        .where(and(eq(N.organizationId, A.ctx.organizationId), isNull(N.readAt), eq(N.kind, "tresorerie_alerte")));
    const C = schema.integrationConnections;
    const run = async (day: string, readOn = day) => {
      await db
        .update(C)
        .set({ lastSyncAt: new Date(`${readOn}T06:00:00Z`) })
        .where(eq(C.organizationId, A.ctx.organizationId));
      return runTreasuryReminders(new Date(`${day}T09:00:00Z`), { force: true });
    };
    // Société sans Finance : rien. Puis le module est ouvert.
    const packs = (modulePacks: string[]) =>
      db.update(schema.organizations).set({ modulePacks }).where(eq(schema.organizations.id, A.ctx.organizationId));
    const [saved] = await db.select({ at: C.lastSyncAt }).from(C).where(eq(C.organizationId, A.ctx.organizationId));
    expect(await runTreasuryReminders(new Date(`${TODAY}T03:00:00Z`), { hour: 4 })).toBe(0);
    expect(await run(TODAY)).toBe(0);
    await packs(["haccp", "rh", "achats", "finance"]);
    // Pennylane pas relu depuis une semaine : rien n'est affirmé.
    expect(await run(TODAY, "2026-11-22")).toBe(0);
    const sansForcer = () => runTreasuryReminders(new Date(`${TODAY}T09:00:00Z`));
    // Accès arrêté : rien n'est contrôlé, et le jour n'est pas compté comme déjà fait à la réouverture (C16-169).
    await db
      .update(C)
      .set({ lastSyncAt: new Date(`${TODAY}T06:00:00Z`) })
      .where(eq(C.organizationId, A.ctx.organizationId));
    await accesArrete(A.ctx.organizationId, true);
    expect(await sansForcer()).toBe(0);
    await accesArrete(A.ctx.organizationId, false);
    const both = await Promise.all([sansForcer(), sansForcer()]);
    expect(both[0]! + both[1]!).toBe(1);
    const [n, ...others] = await bell();
    expect(others).toHaveLength(0);
    expect(n).toMatchObject({
      title: "Trésorerie : 2 points à voir au Comptoir",
      body: "1 facture fournisseur en retard de paiement · 1 facture client à relancer",
      href: `/banque?e=${est}`,
    });
    // L'accueil dit la même chose dans « À faire » : la relance, puis le passage sous le seuil (C08-170).
    const home = async (day: string, ctx = A.ctx) =>
      (await homeTodo(ctx, ["finance"], new Date(`${day}T09:00:00Z`))).tasks.filter((t) => t.module === "finance");
    const now = await home(TODAY);
    expect(now.find((t) => t.key.startsWith("finance-client"))).toMatchObject({
      title: "1 facture client à relancer",
      level: "semaine",
      href: `/banque?e=${est}#echeancier`,
    });
    expect(now.filter((t) => /fournisseur|Facture en retard/.test(t.title)).length).toBeLessThanOrEqual(1);
    expect(await home(TODAY, { ...A.ctx, role: "staff" })).toEqual([]);
    // Mêmes factures une semaine plus tard : silence. La TVA proche est nouvelle, le message redit le reste.
    expect(await run("2026-12-07")).toBe(1);
    expect((await bell()).map((x) => x.body).join()).toMatch(/^Trésorerie prévue sous votre seuil le \d\d\/12 · /);
    expect((await home("2026-12-07")).find((t) => t.key.startsWith("finance-seuil"))).toMatchObject({
      level: "urgent",
      title: expect.stringMatching(/^Trésorerie bientôt/),
    });
    // Pennylane pas relu depuis plus de trois jours : l'accueil ne l'affirme plus.
    expect((await home("2026-12-15")).some((t) => t.key.startsWith("finance-seuil"))).toBe(false);
    expect(await run("2026-12-08")).toBe(0);
    await db.update(C).set({ lastSyncAt: saved!.at }).where(eq(C.organizationId, A.ctx.organizationId));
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

  it("facture reçue deux fois : comptée une seule fois, dite, sauf décision de la payer (C19-116)", async () => {
    const R = schema.pennylaneRecords;
    const before = await cashPosition(A.ctx, est, TODAY, 30);
    const [f80] = await db
      .select()
      .from(R)
      .where(and(eq(R.organizationId, A.ctx.organizationId), eq(R.number, "F-80")));
    const { id: _id, ...copy } = f80!;
    const [dup] = await db
      .insert(R)
      .values({ ...copy, externalId: "80-bis", date: "2026-11-27", payDecision: null })
      .returning({ id: R.id });
    const p = await cashPosition(A.ctx, est, TODAY, 30);
    expect(p.figures.payables.value).toBe(before.figures.payables.value);
    expect(p.figures.end.warnings.join(" ")).toMatch(/1 facture reçue deux fois \(600,00\s€\) : non comptée/);
    // Sa TVA ne se déduit pas deux fois (C19-144).
    expect(p.vat[0]!.deductible).toBe(before.vat[0]!.deductible);
    expect(p.vat[0]!.net).toBe(before.vat[0]!.net);
    expect(p.vat[0]!.warnings.join(" ")).toContain("TVA déduite une seule fois");
    await setPayDecision(A.ctx, dup!.id, "pay", null);
    const paid = await cashPosition(A.ctx, est, TODAY, 30);
    expect(paid.due.filter((d) => d.date === "2026-12-10")).toHaveLength(2);
    await db.delete(R).where(eq(R.id, dup!.id));
  });

  it("caisse importée en retard : ni la moyenne des ventes ni la TVA ne comptent les jours pas lus (C19-117)", async () => {
    const co = await createCompany(B.ctx, { legalName: "Import en retard SAS" });
    const e = (await createEstablishment(B.ctx, { companyId: co.id, name: "Import en retard" })).id;
    const rows = ["date;reference;categorie;montant_ttc;taux_tva;couverts;mode_paiement"];
    // 110 € TTC par jour, dont 10 € de TVA, jusqu'au 10 novembre seulement.
    for (let d = "2026-09-01", k = 0; d <= "2026-11-10"; d = addDays(d, 1), k++)
      rows.push(`${d};T${k};Cuisine;110,00;10;2;CB`);
    expect(
      (await importSalesFile(B.ctx, { establishmentId: e, fileName: "r.csv", today: TODAY, content: rows.join("\n") }))
        .ok,
    ).toBe(true);
    await saveCashSettings(B.ctx, e, { vatRegime: "monthly", vatDueDay: "19" });
    const p = await cashPosition(B.ctx, e, TODAY, 30);
    expect(p.salesTotal).toBe("3300.00"); // 30 jours × 110 €
    expect(p.salesNote).toContain("Dernière vente lue le 10/11/2026.");
    expect(p.vat[0]).toMatchObject({ collected: "100.00", net: "300.00" }); // 10 € × 30 jours
    expect(p.vat[0]!.warnings.join(" ")).toContain("Dernière vente de caisse lue le 10/11/2026");

    // La TVA à payer d'IA.LTAIR est celle de la page Trésorerie, dite estimée (C19-162).
    const vue = { view: viewOf({ modulePacks: PACKS.map((x) => x.code) }), isDemo: false };
    const ici = { ...B.ctx, establishmentIds: [e] };
    const poser = async (q: string, ctx: typeof B.ctx = ici) =>
      (await repondre(ctx, q, vue, null, new Date(`${TODAY}T11:00:00Z`))).blocs;
    for (const q of ["combien de tva à reverser ?", "combien de tva je dois payer ce mois-ci ?"]) {
      const blocs = await poser(q);
      expect(blocs, q).toHaveLength(1);
      expect(blocs[0]!.texte.replace(/\s/g, " "), q).toContain(
        "Environ 300,00 € de TVA à payer le 19/12/2026 (novembre 2026), estimation. 100,00 € de TVA encaissée",
      );
      expect(blocs[0]!.certitude).toBe("partielle");
      expect(blocs[0]!.chiffres![0]!.figure).toMatchObject({ value: "300.00", status: "estimated" });
    }
    // Échéance d'octobre déjà passée, ou question sur la TVA encaissée : les ventes seules.
    for (const q of ["combien de tva je dois en octobre ?", "tva collectée en novembre"])
      expect((await poser(q))[0]!.texte, q).not.toContain("Environ");
    // Sans le droit de voir la banque : la TVA encaissée seulement.
    expect((await poser("combien de tva à reverser ?", { ...ici, role: "manager" }))[0]!.texte).not.toContain(
      "Environ",
    );
    // Sans régime renseigné, aucune estimation : la réponse dit quoi remplir.
    await saveCashSettings(B.ctx, e, { vatRegime: "", vatDueDay: "", alertThreshold: "" });
    const sans = (await poser("combien de tva à reverser ?"))[0]!;
    expect(sans.texte).not.toContain("Environ");
    expect(sans.aSavoir!.join(" ")).toContain("renseignez le régime");
  });

  it("prévision complète : ventes ET salaires, loyer, cotisations, achats habituels, au centime (C19-001)", async () => {
    const co = await createCompany(B.ctx, { legalName: "Habitudes SAS" });
    const e = (await createEstablishment(B.ctx, { companyId: co.id, name: "Habitudes" })).id;
    await createDefaultRules(B.ctx);
    const items: { date: string; label: string; amount: string; categories?: { id: number; label: string }[] }[] = [];
    // 500 € de cartes encaissés chaque jour du 01/09 au 29/11.
    for (let d = "2026-09-01"; d < TODAY; d = addDays(d, 1))
      items.push({ date: d, label: "REMISE CARTE", amount: "500.00" });
    for (const m of ["09", "10", "11"]) {
      items.push({ date: `2026-${m}-05`, label: "VIR LOYER", amount: "-2000.00" });
      items.push({ date: `2026-${m}-15`, label: "PRLV URSSAF", amount: "-1200.00" });
      items.push({ date: `2026-${m}-28`, label: "VIR SALAIRES", amount: "-3000.00" });
    }
    // 700 € de marchandises chaque lundi des 8 dernières semaines.
    for (let k = 1; k <= 8; k++)
      items.push({
        date: addDays(TODAY, -7 * k),
        label: "PRLV PRIMEUR",
        amount: "-700.00",
        categories: [{ id: 1, label: "Achats de marchandises" }],
      });
    const bank: Fetcher = async (url) => {
      const path = new URL(url).pathname.replace(/^.*\/v2/, "");
      if (path === "/me") return res(200, { company: { id: 2, name: "Habitudes SAS" }, user: { first_name: "H" } });
      if (path === "/bank_accounts") return list([{ id: 1, name: "Compte", currency: "EUR", balance: "10000.00" }]);
      if (path === "/transactions")
        return list(items.map((x, id) => ({ id: id + 1, bank_account: { id: 1 }, categories: [], ...x })));
      if (path === "/supplier_invoices" || path === "/customer_invoices") return list([]);
      return res(404, {});
    };
    expect((await savePennylaneToken(B.ctx, e, "pl_habitudes_0123456789abcdef", db, bank)).ok).toBe(true);
    const p = await cashPosition(B.ctx, e, TODAY, 30);
    expect(p.salesTotal).toBe("15000.00"); // 30 jours × 500 €
    const habitual = p.due.filter((d) => d.kind === "habituel");
    expect(habitual.filter((d) => !d.label.startsWith("Achats")).map((d) => [d.date, d.amount])).toEqual([
      ["2026-12-05", "-2000.00"],
      ["2026-12-15", "-1200.00"],
      ["2026-12-28", "-3000.00"],
    ]);
    // Achats : 700 € par semaine, soit 3 000 € sur 30 jours.
    expect(p.totals.habitual).toBe("-9200.00");
    expect(p.missingOutflows).toEqual([]);
    expect(p.figures.end.value).toBe("15800.00"); // 10 000 + 15 000 − 6 200 − 3 000

    // Un flux prévu de la même catégorie remplace l'estimation.
    await savePlanItem(B.ctx, null, {
      establishmentId: e,
      label: "Nouveau loyer",
      category: "loyer",
      direction: "out",
      amount: "2500",
      startDate: "2026-12-05",
      recurrence: "monthly",
    });
    expect((await cashPosition(B.ctx, e, TODAY, 30)).figures.end.value).toBe("15300.00");
    // Pennylane ne reçoit plus la banque depuis dix jours : le rythme des ventes ne baisse pas (C19-120).
    const late = await cashPosition(B.ctx, e, addDays(TODAY, 10), 30);
    expect(late.salesTotal).toBe("15000.00");
    expect(late.salesNote).toContain("Dernière transaction lue le 29/11/2026.");
  });

  it("sans historique bancaire : salaires du dernier mois saisi, et avertissement pour le loyer absent", async () => {
    const co = await createCompany(B.ctx, { legalName: "Caisse seule SAS" });
    const e = (await createEstablishment(B.ctx, { companyId: co.id, name: "Caisse seule" })).id;
    const rows = ["date;reference;categorie;montant_ttc;taux_tva;couverts;mode_paiement"];
    for (let d = addDays(TODAY, -56), k = 0; d < TODAY; d = addDays(d, 1), k++)
      rows.push(`${d};T${k};Cuisine;110,00;10;2;CB`);
    expect(
      (await importSalesFile(B.ctx, { establishmentId: e, fileName: "c.csv", today: TODAY, content: rows.join("\n") }))
        .ok,
    ).toBe(true);
    const before = await cashPosition(B.ctx, e, TODAY, 60);
    expect(before.salesTotal).toBe("6600.00");
    expect(before.missingOutflows).toHaveLength(3);
    expect(before.figures.end.warnings.join(" ")).toContain("trop optimiste");
    await createExpense(B.ctx, {
      establishmentId: e,
      category: "payroll",
      label: "Salaires octobre",
      periodStart: "2026-10-01",
      periodEnd: "2026-10-31",
      amountHt: "1500",
      vatRate: "0",
      dataStatus: "real_unvalidated",
    });
    const p = await cashPosition(B.ctx, e, TODAY, 60);
    expect(p.due.filter((d) => d.kind === "habituel").map((d) => [d.date, d.amount])).toEqual([
      ["2026-11-30", "-1500.00"],
      ["2026-12-31", "-1500.00"],
    ]);
    expect(p.missingOutflows).toEqual(["Loyer et charges locatives"]);
    // Loyer saisi en octobre : repris au 1er de chaque mois, au montant HT saisi.
    await createExpense(B.ctx, {
      establishmentId: e,
      category: "rent",
      label: "Loyer octobre",
      periodStart: "2026-10-01",
      periodEnd: "2026-10-31",
      amountHt: "1000",
      vatRate: "0.20",
      dataStatus: "real_unvalidated",
    });
    const withRent = await cashPosition(B.ctx, e, TODAY, 60);
    expect(withRent.due.filter((d) => d.label.startsWith("Loyer")).map((d) => [d.date, d.amount])).toEqual([
      ["2026-12-01", "-1000.00"],
      ["2027-01-01", "-1000.00"],
    ]);
    expect(withRent.missingOutflows).toEqual([]);
  });

  it("déconnexion : toutes les données Pennylane disparaissent de la trésorerie", async () => {
    await disconnectPennylane(A.ctx, est);
    const p = await cashPosition(A.ctx, est, TODAY, 30);
    expect(p.connected).toBe(false);
    expect(p.txs).toEqual([]);
    expect(p.figures.balance.value).toBeNull();
  });
});
