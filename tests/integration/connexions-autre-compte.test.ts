import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { addDays } from "@/lib/finance";
import type { Fetcher } from "@/lib/pennylane/client";
import type { Fetcher as CashpadFetcher } from "@/lib/cashpad/client";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { disconnectCashpad, saveCashpadAccess, syncCashpad } from "@/lib/services/finance/cashpad";
import { createAsset } from "@/lib/services/finance/fixed-assets";
import { disconnectPennylane, savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import { syncPennylane } from "@/lib/services/finance/pennylane";
import { setPennylaneCategorySpread, setPennylaneCategoryTarget } from "@/lib/services/finance/pennylane-categories";
import { setPayDecision } from "@/lib/services/finance/payables";
import { createSupplierInPennylane } from "@/lib/services/finance/pennylane-write-creation";
import { disconnectMeta, saveMetaConnection } from "@/lib/services/marketing/social-connexion";
import { runSocialPublisher } from "@/lib/services/marketing/social-envoi";
import { getSocialSettings, saveSocialSettings } from "@/lib/services/marketing/social-reglages";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { runPaymentNoticesFor, setPaymentNoticesEnabled } from "@/lib/services/purchasing/supplier-payment-notices";
import type { MetaFetcher } from "@/lib/social/meta";
import { makeTenant, resetTestDatabase } from "./helpers";

// Chantier 07, tours 137-138 : compte débranché, puis rebranché sur un autre. Données fictives, aucune requête réseau.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string;
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Autre compte", "owner", ["marketing", "finance", "achats"]);
  const co = await createCompany(A.ctx, { legalName: "Autre compte SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bastille" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Annexe" })).id;
});
afterAll(() => pool.end());

describe("Facebook et Instagram", () => {
  const P = schema.socialPosts;
  const relier = (page: string, fetcher?: MetaFetcher) =>
    saveMetaConnection(A.ctx, est, "EAAB" + "x".repeat(60), page, db, fetcher);
  let n = 0;
  const programmer = async () =>
    (
      await db
        .insert(P)
        .values({
          organizationId: A.org.id,
          establishmentId: est,
          source: "manuel",
          kind: "post",
          networks: ["facebook"],
          caption: `Texte ${++n}`,
          scheduledAt: new Date(Date.now() - 60_000),
          status: "planifie",
          approvedBy: A.userId,
          approvedAt: new Date(),
          publicToken: String(n).repeat(32),
          image: Buffer.from("x"),
          imageMime: "image/png",
        })
        .returning({ id: P.id })
    )[0]!.id;
  const etat = async (id: string) =>
    (await db.select({ s: P.status, e: P.lastError, by: P.approvedBy }).from(P).where(eq(P.id, id)))[0]!;

  it("première page, ou même page reliée de nouveau : rien ne change", async () => {
    const id = await programmer();
    await relier("111111111");
    await saveSocialSettings(A.ctx, est, { ...(await getSocialSettings(A.ctx, est)), requireApproval: false });
    await relier("111111111");
    await disconnectMeta(A.ctx, est);
    await relier("111111111");
    expect(await etat(id)).toMatchObject({ s: "planifie", by: A.userId });
    expect((await getSocialSettings(A.ctx, est)).requireApproval).toBe(false);
  });

  it("C07-209 : autre page reliée après une déconnexion, rien ne part sans un nouvel accord", async () => {
    await disconnectMeta(A.ctx, est);
    await relier("222222222");
    const [post] = await db.select({ id: P.id }).from(P);
    expect(await etat(post!.id)).toMatchObject({ s: "a_valider", by: null, e: expect.stringMatching(/^Prévue pour/) });
    expect((await getSocialSettings(A.ctx, est)).requireApproval).toBe(true);
    expect(await runSocialPublisher(new Date(), "https://altair.test", db)).toMatchObject({ published: 0 });
    const N = schema.notifications;
    const dites = await db.select({ t: N.title }).from(N).where(eq(N.kind, "social_a_valider"));
    expect(dites).toEqual([{ t: "Page Facebook changée : 1 publication à valider" }]);
  });

  it("C07-210 : un mauvais code ne coupe pas la page qui publie", async () => {
    const id = await programmer();
    const refus: MetaFetcher = async () => ({
      status: 400,
      text: async () => JSON.stringify({ error: { message: "x", code: 100 } }),
    });
    await expect(relier("333333333", refus)).rejects.toThrow(/Rien n'a changé/);
    const IC = schema.integrationConnections;
    const [c] = await db
      .select()
      .from(IC)
      .where(and(eq(IC.provider, "meta"), eq(IC.establishmentId, est)));
    expect(c).toMatchObject({ status: "connected", publicConfig: { pageId: "222222222" } });
    expect((await etat(id)).s).toBe("planifie");
  });
});

describe("Pennylane", () => {
  const cle = (n: number) => `pl_test_societe_${n}_0123456789`;
  const CFG = { address: "resto@test.local", senderName: "Bastille", appUrl: "https://altair.paris" };
  let fiches = 0;
  /** Deux sociétés fictives : la société n a les factures n01 et n02, déjà payées. */
  const penny: Fetcher = async (url, init) => {
    const res = (status: number, body: unknown) => ({
      status,
      headers: { get: () => null },
      text: async () => JSON.stringify(body),
    });
    const s = Number(/societe_(\d)/.exec(init.headers.Authorization ?? "")?.[1]);
    const path = new URL(url).pathname.replace(/^.*\/v2/, "");
    if (path === "/me") return res(200, { company: { id: s, name: `Société ${s}` } });
    if (path === "/suppliers" && init.method === "POST") return res(201, { id: s * 1000 + ++fiches });
    if (path === "/supplier_invoices")
      return res(200, {
        has_more: false,
        next_cursor: null,
        items: [1, 2].map((i) => ({
          id: s * 100 + i,
          invoice_number: `S${s}-${i}`,
          supplier: { id: 5, name: "Marée Durand" },
          label: "Marée Durand",
          date: addDays(TODAY, -20 - i),
          amount: "120.00",
          remaining_amount_with_tax: "0.00",
          payment_status: "paid",
        })),
      });
    if (path === "/suppliers")
      return res(200, { has_more: false, next_cursor: null, items: [{ id: 5, name: "Marée Durand" }] });
    if (path === "/customer_invoices" || path === "/transactions")
      return res(200, { has_more: false, next_cursor: null, items: [] });
    return res(403, {});
  };
  const relier = (n: number) => savePennylaneToken(A.ctx, est, cle(n), db, penny);
  const passe = () => runPaymentNoticesFor(A.org.id, new Date(), db, CFG);
  const R = schema.pennylaneRecords;
  const facture = async (externalId: string) =>
    (await db.select({ id: R.id }).from(R).where(eq(R.externalId, externalId)))[0]!.id;

  it("C07-211 : relié, délié ou changé, aucun fournisseur ne reçoit l'avis d'anciennes factures", async () => {
    await createSupplier(A.ctx, { name: "Marée Durand", email: "compta@maree.test" });
    await setPaymentNoticesEnabled(A.ctx, true);
    expect(await passe()).toMatchObject({ emails: 0 });
    expect(await relier(1)).toMatchObject({ ok: true });
    expect(await passe()).toEqual({ emails: 0, invoices: 0, archived: 2 });
    await disconnectPennylane(A.ctx, est);
    await relier(1);
    expect(await passe()).toEqual({ emails: 0, invoices: 0, archived: 2 });
    // Une facture payée ensuite part normalement.
    await db.insert(R).values({
      organizationId: A.org.id,
      establishmentId: est,
      kind: "supplier_invoice",
      raw: {},
      externalId: "199",
      number: "S1-99",
      thirdParty: "Marée Durand",
      date: addDays(TODAY, -5),
      amount: "50.00",
      remaining: "0",
      paymentStatus: "paid",
    });
    expect(await passe()).toMatchObject({ emails: 1, invoices: 1 });
  });

  it("C07-211 : première lecture pas finie, le restaurant attend", async () => {
    const IC = schema.integrationConnections;
    const moi = and(eq(IC.provider, "pennylane"), eq(IC.establishmentId, est));
    const [c] = await db.select().from(IC).where(moi);
    await db
      .update(IC)
      .set({ publicConfig: { companyId: "1" } })
      .where(moi);
    await db.update(R).set({ number: "S1-100", externalId: "200" }).where(eq(R.externalId, "199"));
    await db.delete(schema.supplierPaymentNotices);
    expect(await passe()).toEqual({ emails: 0, invoices: 0, archived: 0 });
    await db.update(IC).set({ publicConfig: c!.publicConfig }).where(moi);
  });

  it("C07-213 : même société reliée de nouveau, le bien du registre retrouve sa facture", async () => {
    const F = schema.fixedAssets;
    const bien = await createAsset(A.ctx, {
      establishmentId: est,
      label: "Four",
      category: "materiel_cuisine",
      financing: "achat",
      acquiredOn: addDays(TODAY, -21),
      amountHt: "100",
      usefulLifeMonths: "60",
      pennylaneRecordId: await facture("101"),
    });
    const lien = async () => (await db.select({ r: F.pennylaneRecordId }).from(F).where(eq(F.id, bien.id)))[0]!.r;
    await disconnectPennylane(A.ctx, est);
    expect(await lien()).toBeNull();
    await relier(2);
    expect(await lien()).toBeNull();
    await disconnectPennylane(A.ctx, est);
    await relier(1);
    expect(await lien()).toBe(await facture("101"));
  });

  it("C07-280 : même société reliée de nouveau, les choix faits dans ALTAIR reviennent une seule fois", async () => {
    const [M, S, X, I] = [
      schema.pennylaneCategoryMappings,
      schema.pennylaneCategorySpreads,
      schema.pennylaneMatchDecisions,
      schema.maintenanceInvoices,
    ];
    const org = { organizationId: A.org.id };
    const ici = { ...org, establishmentId: est };
    await setPennylaneCategoryTarget(A.ctx, { label: "Énergie", target: "none" });
    await setPennylaneCategorySpread(A.ctx, { label: "Loyer", months: 3 });
    await setPayDecision(A.ctx, await facture("101"), "hold", "Livraison jamais reçue");
    const [s] = await db.select({ id: schema.suppliers.id }).from(schema.suppliers).limit(1);
    const [achat] = await db
      .insert(schema.purchaseInvoices)
      .values({
        ...ici,
        supplierId: s!.id,
        invoiceNumber: "S1-2 bis",
        invoiceDate: addDays(TODAY, -22),
        totalHt: "100",
        totalVat: "20",
        totalTtc: "120",
        createdBy: A.userId,
      })
      .returning();
    await db.insert(X).values({
      ...ici,
      pennylaneRecordId: await facture("102"),
      purchaseInvoiceId: achat!.id,
      decision: "distinct",
      decidedBy: A.userId,
    });
    const [four] = await db
      .insert(schema.equipment)
      .values({ ...ici, name: "Four", kind: "autre", createdBy: A.userId })
      .returning();
    const reparation = async (externalId: string, detachee: boolean) =>
      db.insert(I).values({
        ...ici,
        equipmentId: four!.id,
        source: "pennylane",
        pennylaneRecordId: await facture(externalId),
        invoiceNumber: `S1-${externalId.slice(-1)}`,
        invoiceDate: addDays(TODAY, -21),
        amountTtc: "120",
        linkedBy: A.userId,
        ...(detachee ? { cancelledAt: new Date(), cancelledBy: A.userId, cancelReason: "Pas la bonne" } : {}),
      });
    await reparation("101", false);
    await reparation("102", true);
    const etat = async () => ({
      postes: (await db.select({ k: M.label, t: M.target }).from(M)).map((x) => [x.k, x.t]),
      etalements: (await db.select({ k: S.label, m: S.months }).from(S)).map((x) => [x.k, x.m]),
      payer: (
        await db.select({ e: R.externalId, d: R.payDecision, m: R.payDecisionReason }).from(R).orderBy(R.externalId)
      ).map((x) => [x.e, x.d, x.m]),
      jumelles: (
        await db
          .select({ e: R.externalId, d: X.decision, p: X.purchaseInvoiceId })
          .from(X)
          .innerJoin(R, eq(R.id, X.pennylaneRecordId))
      ).map((x) => [x.e, x.d, x.p]),
      reparations: (
        await db
          .select({ n: I.invoiceNumber, e: R.externalId, a: I.cancelReason, le: I.cancelledAt })
          .from(I)
          .innerJoin(R, eq(R.id, I.pennylaneRecordId))
          .orderBy(I.invoiceNumber)
      ).map((x) => [x.n, x.e, x.a, !!x.le]),
    });
    const avant = await etat();
    expect(avant).toMatchObject({
      postes: [["Énergie", null]],
      etalements: [["Loyer", 3]],
      jumelles: [["102", "distinct", achat!.id]],
      reparations: [
        ["S1-1", "101", null, false],
        ["S1-2", "102", "Pas la bonne", true],
      ],
    });
    // Une autre société n'en reçoit rien.
    await disconnectPennylane(A.ctx, est);
    await relier(2);
    expect(await etat()).toMatchObject({ postes: [], etalements: [], jumelles: [], reparations: [] });
    expect((await etat()).payer.every((x) => x[1] === null)).toBe(true);
    await disconnectPennylane(A.ctx, est);
    await relier(1);
    expect(await etat()).toEqual(avant);
    // Un choix retiré ensuite ne revient pas à la lecture suivante.
    await setPennylaneCategoryTarget(A.ctx, { label: "Énergie", target: "auto" });
    await setPayDecision(A.ctx, await facture("101"), null, null);
    await syncPennylane(A.ctx, est, db, penny);
    expect((await etat()).postes).toEqual([]);
    expect((await etat()).payer.every((x) => x[1] === null)).toBe(true);
  });

  it("C07-214 : le numéro d'une fiche créée chez l'ancienne société n'est pas repris chez la nouvelle", async () => {
    const fiche = () => createSupplierInPennylane(A.ctx, est, { name: "Neuf" } as never, db, penny);
    const un = await fiche();
    expect(await fiche()).toBe(un);
    await disconnectPennylane(A.ctx, est);
    await relier(2);
    expect(await fiche()).toMatch(/^2\d{3}$/);
  });

  it("C07-215 : le coefficient de charges de l'ancienne société quitte les mois ouverts", async () => {
    const { syncChargeRateFromBooks } = await import("@/lib/services/team/payroll-cost");
    const { autreSocieteJusqua } = await import("@/lib/services/finance/pennylane-societe");
    const p = schema.payrollParameters;
    const mois = (social: string) =>
      Object.fromEntries(
        ["2026-09", "2026-10", "2026-11"].map((m) => [m, { wages: "10000.00", social, total: "10000.00" }]),
      );
    const lire = async (books: Parameters<typeof syncChargeRateFromBooks>[2]) =>
      syncChargeRateFromBooks(A.org.id, est, books, { userId: null }, "2026-12-20", db, {
        depuis: await autreSocieteJusqua(A.org.id, est, db),
      });
    const taux = async () =>
      (
        await db
          .select({ f: p.effectiveFrom, t: p.employerChargePct })
          .from(p)
          .where(eq(p.establishmentId, est))
          .orderBy(p.effectiveFrom)
      )
        .filter((x) => x.t !== null)
        .map((x) => [x.f, x.t]);
    await lire(mois("4000.00"));
    expect(await taux()).toEqual([["2000-01-01", "40.00"]]);
    await disconnectPennylane(A.ctx, est);
    await relier(1);
    // Pas encore de paie chez la nouvelle : plus aucun coefficient plutôt que celui d'une autre société.
    expect(await lire({})).toMatchObject({ saved: null });
    expect(await taux()).toEqual([]);
    await lire(mois("3000.00"));
    expect(await taux()).toEqual([["2000-01-01", "30.00"]]);
    // Ensuite, un rapport qui change ne touche plus les mois passés.
    await lire(mois("3500.00"));
    expect(await taux()).toEqual([
      ["2000-01-01", "30.00"],
      ["2026-12-01", "35.00"],
    ]);
  });
});

describe("Cashpad", () => {
  const caisse: CashpadFetcher = async (url) => {
    const u = new URL(url);
    const body = (data: unknown) => ({
      status: 200,
      text: async () => JSON.stringify({ succeeded: true, version: "2.10", data }),
    });
    const jour = `${addDays(TODAY, -2)}T12:00:00+01:00`;
    if (u.pathname.endsWith("/archives"))
      return body(
        Number(u.searchParams.get("start_sequential_id") ?? 0) > 1
          ? []
          : [{ sequential_id: 1, range_begin_date: jour }],
      );
    if (u.pathname.endsWith("/archive_content"))
      return body({
        sequential_id: 1,
        range_begin_date: jour,
        total: { total_with_taxes: 11000 },
        receipts: [TICKET(jour)],
      });
    return { status: 404, text: async () => "" };
  };
  const TICKET = (jour: string) => ({
    sequential_id: 10,
    date_closed: jour,
    total_with_taxes: 11000,
    items: [
      {
        type: "product",
        quantity: 1000,
        final_price: 11000,
        unit_price: 11000,
        product: { name: "Plat du jour", id: "P1" },
        taxes: [{ rate: 100, total_with_taxes: 11000, total_without_taxes: 10000 }],
      },
    ],
    taxes: [{ rate: 100, total_with_taxes: 11000, total_without_taxes: 10000 }],
    payments: [{ paymentmethod: { name: "CB" }, amount: 11000 }],
  });
  const acces = (installationId: string) => ({
    baseUrl: "",
    installationId,
    email: "api@resto.example",
    token: "cle-api-cashpad-1234",
  });

  it("C07-216 : une même caisse ne se relie pas à deux restaurants", async () => {
    await saveCashpadAccess(A.ctx, est, acces("INST1"), db, caisse);
    await expect(saveCashpadAccess(A.ctx, est2, acces("INST1"), db, caisse)).rejects.toThrow(
      /déjà reliée à « Bastille »/,
    );
    await syncCashpad(A.ctx, est, db, caisse);
    await disconnectCashpad(A.ctx, est);
    expect(await saveCashpadAccess(A.ctx, est2, acces("INST1"), db, caisse)).toMatchObject({ ok: true, anciennes: 0 });
  });

  it("C07-234 : caisse en erreur qui a déjà lu des ventes, elle ne se relie pas ailleurs", async () => {
    const IC = schema.integrationConnections;
    const la = and(eq(IC.establishmentId, est2), eq(IC.provider, "cashpad"));
    // Accès refusé un moment : la lecture automatique continue d'essayer.
    await db.update(IC).set({ status: "error", lastError: "refus", lastSyncAt: new Date() }).where(la);
    await expect(saveCashpadAccess(A.ctx, est, acces("INST1"), db, caisse)).rejects.toThrow(/déjà reliée à « Annexe »/);
    // Faute de frappe jamais acceptée par Cashpad : elle ne bloque personne.
    await db.update(IC).set({ lastSyncAt: null }).where(la);
    expect(await saveCashpadAccess(A.ctx, est, acces("INST1"), db, caisse)).toMatchObject({ ok: true });
    await disconnectCashpad(A.ctx, est);
    await db.update(IC).set({ status: "connected", lastError: null }).where(la);
  });

  it("C07-216 : autre caisse reliée, les clôtures de l'ancienne encore dans les ventes sont annoncées", async () => {
    const B = schema.salesImportBatches;
    const lues = await db.$count(B, and(eq(B.establishmentId, est), eq(B.source, "cashpad")));
    expect(lues).toBe(1);
    expect(await saveCashpadAccess(A.ctx, est, acces("INST2"), db, caisse)).toMatchObject({ ok: true, anciennes: 1 });
    expect(await saveCashpadAccess(A.ctx, est, acces("INST2"), db, caisse)).toMatchObject({ anciennes: 0 });
  });
});
