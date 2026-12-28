/** Abonnement de bout en bout : signature, factures, fichier de la banque, refus, virement, fermeture, reprise, arrêt. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, isNull, inArray, like, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { withTenant } from "@/lib/db/tenant";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { dayFr, parisDay, parisMidnight } from "@/lib/billing/calendar";
import { MARK } from "@/lib/billing/state";
import { replaceEmailByAltair } from "@/lib/services/account/account";
import { accountBillingState, assertNoSubscription, debitStaysNote } from "@/lib/services/billing/accounts";
import { countRealAccounts, grantOffer } from "@/lib/services/billing/offer";
import { saveSettings, settingsView } from "@/lib/services/billing/settings";
import {
  changeIban,
  changeInvoiceContact,
  declareTransfer,
  MAX_SIGNATURES_A_DAY,
  memberBilling,
  memberInvoice,
  setStop,
  subscribe,
} from "@/lib/services/billing/subscription";
import {
  batchXml,
  cancelInvoice,
  confirmBatch,
  createBatch,
  dropBatch,
  markAllTransfers,
  markTransfer,
  reportRefusal,
  undoTransfer,
} from "@/lib/services/billing/collections";
import {
  allowDespiteDebt,
  billingBeforeDeletion,
  billingOverview,
  clientBilling,
  debitsView,
  setFreeUntil,
  stopNow,
  unpaidView,
} from "@/lib/services/billing/billing-admin";
import {
  canReceiveOffer,
  membersWithoutOffer,
  openOfferToMembers,
  runBilling,
} from "@/lib/services/billing/billing-run";
import { issueDue } from "@/lib/services/billing/invoices";
import { deleteClientNow } from "@/lib/services/platform/platform-admin";
import { invoiceMonths, invoicesCsv } from "@/lib/services/billing/invoice-export";
import { adminJournal } from "@/lib/services/platform/admin-journal";
import { billingRevenue, revenueByMonth, revenueCsv } from "@/lib/services/billing/revenue";
import { runEinvoices } from "@/lib/services/billing/einvoices";
import { invoicePdf } from "@/lib/billing/documents";
import { pdfOfInvoice } from "@/lib/services/billing/invoice-pdf";
import { closureBlockedBy, requestAccountClosure } from "@/lib/services/account/account-closure";
import { deleteCompany, previewCompanyDeletion } from "@/lib/services/account/company-deletion";
import { deleteEstablishment, previewEstablishmentDeletion } from "@/lib/services/account/establishment-deletion";
import { droitsDesRestaurants } from "../../scripts/db-roles";
import { dropPastMails } from "@/lib/services/core/mail-perimes";
import { deliverOutbox } from "@/lib/services/core/mail-envoi";
import { connectPlatformMailbox, makeTenant, markArchivesTaken, resetTestDatabase } from "./helpers";

type Tenant = Awaited<ReturnType<typeof makeTenant>>;
const ICS = "FR72ZZZ123456";
const IBANS = [
  "FR7630006000011234567890189",
  "FR7630004008230001000015708",
  "FR7630004008230001000115715",
  "FR7630004008230001000215722",
];
const meta = { ip: "192.0.2.1", userAgent: "test" };
const at = (day: string) => new Date(`${day}T09:00:00Z`);
const I = schema.billingInvoices;

/** SIREN valides et différents : la dernière place est la clé de contrôle. */
let sirens = 0;
function nextSiren(): string {
  const base = String(98037600 + ++sirens);
  for (let k = 0; k < 10; k++) {
    const s = `${base}${k}`;
    const sum = [...s].reverse().reduce((n, c, i) => {
      const v = Number(c) * (i % 2 ? 2 : 1);
      return n + (v > 9 ? v - 9 : v);
    }, 0);
    if (sum % 10 === 0) return s;
  }
  throw new Error("siren");
}

async function place(t: Tenant, name: string, companyId?: string) {
  const company =
    companyId ??
    (
      await db
        .insert(schema.companies)
        .values({ organizationId: t.org.id, legalName: `SAS ${name}`, siren: nextSiren() })
        .returning()
    )[0]!.id;
  const [e] = await db
    .insert(schema.establishments)
    .values({
      organizationId: t.org.id,
      companyId: company,
      name,
      addressLine: "1 rue du Test",
      postalCode: "75001",
      city: "Paris",
    })
    .returning();
  return { id: e!.id, companyId: company };
}
/** Compte avec sa période gratuite jusqu'à `free` (premier jour payant) ; déjà prévenu de la fin. */
async function member(name: string, free: string, establishments = 1) {
  const t = await makeTenant(name);
  const first = await place(t, name);
  for (let i = 1; i < establishments; i++) await place(t, `${name} ${i + 1}`, first.companyId);
  await db.insert(schema.billingAccounts).values({
    organizationId: t.org.id,
    offer: "essai",
    freeUntil: parisMidnight(free),
    reminders: { [`fin-7:${parisMidnight(free).toISOString().slice(0, 10)}`]: "x" },
  });
  return { ...t, ...first };
}
type Member = Awaited<ReturnType<typeof member>>;

/** Signature telle que le formulaire l'envoie, avec les coordonnées déjà affichées. */
async function sign(m: Pick<Member, "ctx">, day: string, over: Partial<Parameters<typeof subscribe>[2]> = {}) {
  const page = (await withTenant(m.ctx.organizationId, () => memberBilling(m.ctx, "patron@exemple.fr", at(day))))!;
  const o = page.offer!;
  return withTenant(m.ctx.organizationId, () =>
    subscribe(
      m.ctx,
      "Le Patron",
      { companyId: o.companyId, ...o.debtor, iban: IBANS[0]!, accepted: true, terms: page.contract!.terms, ...over },
      meta,
      at(day),
    ),
  );
}
const invoices = (m: Tenant) => db.select().from(I).where(eq(I.accountRef, m.org.id)).orderBy(I.number);
const state = (m: Tenant, day: string) => accountBillingState(m.org, at(day));
const mails = async () =>
  (await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.kind, "abonnement"))).map((x) => x.subject);
/** Fichier du mois, envoyé et encaissé. */
async function collect(admin: string, day: string, paidOn: string) {
  const b = await createBatch(admin, meta, at(day));
  await confirmBatch(admin, b.id, meta, at(paidOn));
  return b;
}

let P: Tenant;
let admin = "";
beforeAll(async () => {
  await resetTestDatabase();
  // Droits du serveur en ligne : les tables de l'éditeur sont fermées aux restaurants (C13-166).
  const c = await pool.connect();
  await c.query("BEGIN");
  await droitsDesRestaurants(c);
  await c.query("COMMIT");
  c.release();
  P = await makeTenant("Plateforme");
  admin = P.userId;
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, P.org.id));
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, P.userId));
  await connectPlatformMailbox(P.org.id);
});
beforeEach(async () => {
  // La passe automatique parcourt tous les comptes : ceux des tests précédents n'y sont plus.
  await db.delete(I);
  await db.delete(schema.billingBatches);
  await db.delete(schema.billingSubscriptions);
  await db.delete(schema.billingMandates);
  await db.delete(schema.billingAccounts);
  await db.delete(schema.billingTrials);
  await db.delete(schema.billingSettings);
  await db.delete(schema.emailOutbox);
  await saveSettings(admin, { creditorId: ICS, iban: IBANS[3]!, fileVersion: "08", pennylaneToken: "" }, meta);
});
afterAll(async () => {
  await pool.end();
});

describe("ouverture des abonnements", () => {
  it("fermés tant que la banque n'est pas enregistrée : rien à signer, personne coupé, aucun e-mail", async () => {
    await db.delete(schema.billingSettings);
    const m = await member("Ferme", "2027-02-01");
    const page = (await memberBilling(m.ctx, "a@b.fr", at("2027-06-01")))!;
    expect([page.open, page.offer, page.state.kind]).toEqual([false, null, "gratuit"]);
    expect(await runBilling(at("2027-06-01"))).toEqual({ invoices: 0, mails: 0, failed: 0 });
    expect(await mails()).toEqual([]);
  });
  it("réglages : clé de l'identifiant vérifiée, aucun secret relu, réservé au fondateur, figés après une signature", async () => {
    const m = await member("Reglages", "2027-05-01");
    const good = { creditorId: ICS, iban: "", fileVersion: "02", pennylaneToken: "" };
    await expect(saveSettings(admin, { ...good, creditorId: "FR96ZZZ123456" }, meta)).rejects.toThrow(/identifiant/);
    await expect(saveSettings(m.userId, good, meta)).rejects.toThrow();
    expect(await saveSettings(admin, good, meta)).toEqual({ opened: false, pennylane: null });
    expect(await settingsView(admin)).toEqual({
      creditorId: ICS,
      ibanLast4: IBANS[3]!.slice(-4),
      fileVersion: "02",
      pennylane: false,
    });
    await sign(m, "2027-04-05");
    await expect(saveSettings(admin, { ...good, creditorId: "FR45ZZZ123457" }, meta)).rejects.toThrow();
  });
});

describe("offre de lancement", () => {
  it("la dernière place ne part qu'une fois ; une seconde période gratuite n'est pas donnée à la même société", async () => {
    const before = await countRealAccounts();
    const some = [];
    for (let i = before; i < 9; i++) some.push(await makeTenant(`Neuf${i}`));
    expect(await countRealAccounts()).toBe(9);
    const last = await Promise.all(
      ["Dix", "Onze"].map(async (n) => {
        const t = await makeTenant(n);
        await db.update(schema.users).set({ emailVerificationPending: true }).where(eq(schema.users.id, t.userId));
        return t;
      }),
    );
    const offers = await Promise.all(
      last.map((t) =>
        db.transaction(async (tx) => {
          await tx.update(schema.users).set({ emailVerificationPending: false }).where(eq(schema.users.id, t.userId));
          return grantOffer(tx, t.org.id);
        }),
      ),
    );
    expect(offers.sort()).toEqual(["essai", "lancement"]);
    const [a, b] = [await makeTenant("Premier"), await makeTenant("Second")];
    const pa = await place(a, "Chez Gaston");
    const [c] = await db.select().from(schema.companies).where(eq(schema.companies.id, pa.companyId));
    const now = at("2027-01-05");
    await db.transaction((tx) => grantOffer(tx, a.org.id, now));
    const pb = await place(b, "Autre nom");
    await db.update(schema.companies).set({ siren: c!.siren }).where(eq(schema.companies.id, pb.companyId));
    await db.transaction((tx) => grantOffer(tx, b.org.id, at("2027-02-20")));
    const rows = await db.select().from(schema.billingAccounts);
    const of = (t: Tenant) => rows.find((r) => r.organizationId === t.org.id)!;
    expect(of(b).freeUntil).toEqual(of(a).freeUntil);
    expect(of(b).reminders[MARK.reused]).toBeTruthy();
    const all = [...some, ...last, a, b].map((t) => t.org.id);
    await db.delete(schema.memberships).where(inArray(schema.memberships.organizationId, all));
  });
  it("membres déjà inscrits : six mois et un e-mail, une seule fois, seulement sur le clic du fondateur", async () => {
    const t = await makeTenant("Ancien");
    expect((await membersWithoutOffer(admin)).map((x) => x.id)).toContain(t.org.id);
    await runBilling(at("2027-01-05"));
    expect(await db.select().from(schema.billingAccounts)).toEqual([]);
    // Un seul membre pour essayer (C14-225) : les autres n'ont rien, même après une passe ; la deuxième fois est refusée.
    const seul = await makeTenant("Seul");
    expect(await canReceiveOffer(admin, seul.org.id)).toBe(true);
    expect((await openOfferToMembers(admin, meta, db, at("2027-01-05"), seul.org.id)).members).toBe(1);
    await runBilling(at("2027-01-05"));
    expect((await db.select().from(schema.billingAccounts)).map((x) => x.organizationId)).toEqual([seul.org.id]);
    await expect(openOfferToMembers(admin, meta, db, at("2027-01-05"), seul.org.id)).rejects.toThrow(/déjà une offre/);
    expect(await canReceiveOffer(admin, seul.org.id)).toBe(false);
    const seulMails = (await mails()).filter((s) => s.includes("offre de lancement")).length;
    const r = await openOfferToMembers(admin, meta, db, at("2027-01-05"));
    expect(r.members).toBeGreaterThan(0);
    expect((await openOfferToMembers(admin, meta, db, at("2027-01-06"))).members).toBe(0);
    expect(parisDay((await accountRow(t)).freeUntil)).toBe("2027-08-01");
    expect((await mails()).filter((s) => s.includes("offre de lancement"))).toHaveLength(r.mails + seulMails);
  });
});
const accountRow = async (t: Tenant) =>
  (await db.select().from(schema.billingAccounts).where(eq(schema.billingAccounts.organizationId, t.org.id)))[0]!;

describe("signer", () => {
  it("pendant la période gratuite : rien à payer, mandat et texte signés gardés chiffrés, IBAN jamais en clair", async () => {
    const m = await member("Signe", "2027-05-01");
    expect(await sign(m, "2027-04-05")).toEqual({ toTransfer: [] });
    const [mandate] = await db.select().from(schema.billingMandates);
    expect(mandate).toMatchObject({
      debtorName: "SAS Signe",
      creditorId: ICS,
      ibanLast4: "0189",
      signerName: "Le Patron",
      ip: meta.ip,
    });
    expect(JSON.stringify(mandate)).not.toContain(IBANS[0]);
    const [s] = await db.select().from(schema.billingSubscriptions);
    expect(s).toMatchObject({
      priceCents: 24900,
      startsOn: "2027-05-01",
      engagedUntil: "2028-04-30",
      invoicedUntil: null,
    });
    expect(await invoices(m)).toEqual([]);
    expect(await state(m, "2027-04-06")).toEqual({ kind: "abonne" });
    await runBilling(at("2027-04-06"));
    expect(await mails()).toEqual(["ALTAIR : votre abonnement est signé"]);
    await runBilling(at("2027-04-07"));
    expect(await mails()).toHaveLength(1);
  });
  it("double clic : un seul abonnement ; case non cochée, IBAN faux ou texte changé : refusé, rien n'est créé", async () => {
    const m = await member("Double", "2027-05-01");
    await expect(sign(m, "2027-04-05", { accepted: false })).rejects.toThrow(/Cochez/);
    await expect(sign(m, "2027-04-05", { iban: "FR7630006000011234567890188" })).rejects.toThrow(/IBAN/);
    await expect(sign(m, "2027-04-05", { siren: "123456789" })).rejects.toThrow(/SIREN/);
    await expect(sign(m, "2027-04-05", { postalCode: "97400" })).rejects.toThrow(/outre-mer/);
    await expect(sign(m, "2027-04-05", { terms: "x" })).rejects.toThrow(/Rechargez/);
    expect(await db.select().from(schema.billingMandates)).toEqual([]);
    const page = (await memberBilling(m.ctx, "a@b.fr", at("2027-04-05")))!;
    const input = {
      companyId: m.companyId,
      ...page.offer!.debtor,
      iban: IBANS[0]!,
      accepted: true,
      terms: page.contract!.terms,
    };
    const r = await Promise.allSettled([1, 2].map(() => subscribe(m.ctx, "P", input, meta, at("2027-04-05"))));
    expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await db.select().from(schema.billingSubscriptions)).toHaveLength(1);
    expect(await db.select().from(schema.billingMandates)).toHaveLength(1);
    // Page ouverte avant le 10, signée après : le premier paiement n'est plus le même, il faut relire.
    const late = await member("Tard", "2027-05-01");
    const old = (await memberBilling(late.ctx, "a@b.fr", at("2027-04-30")))!;
    const after = {
      companyId: late.companyId,
      ...old.offer!.debtor,
      iban: IBANS[1]!,
      accepted: true,
      terms: old.contract!.terms,
    };
    await expect(subscribe(late.ctx, "P", after, meta, at("2027-05-02"))).rejects.toThrow(/Rechargez/);
  });
  it("chaque signature prévient le propriétaire, et un compte n'en fait pas partir des dizaines", async () => {
    const m = await member("Avis", "2027-05-01");
    await sign(m, "2027-04-05", { email: "quelqu.un@ailleurs.fr" });
    const change = (n: number) =>
      changeIban(
        m.ctx,
        "Le Patron",
        { companyId: m.companyId, iban: IBANS[n % 2 ? 1 : 2]!, accepted: true },
        meta,
        at("2027-04-05"),
      );
    for (let n = 1; n < MAX_SIGNATURES_A_DAY; n++) await change(n);
    await expect(change(MAX_SIGNATURES_A_DAY)).rejects.toThrow(/Trop de documents signés/);
    const N = schema.notifications;
    const told = await db
      .select({ title: N.title, userId: N.userId })
      .from(N)
      .where(and(eq(N.organizationId, m.org.id), eq(N.kind, "mandat_signe")));
    expect(told.filter((x) => x.title === "Abonnement à ALTAIR signé" && x.userId === m.userId)).toHaveLength(1);
    expect(told.some((x) => x.title.startsWith("Compte bancaire des prélèvements"))).toBe(true);
    // Le lendemain, un vrai changement passe.
    await changeIban(
      m.ctx,
      "Le Patron",
      { companyId: m.companyId, iban: IBANS[0]!, accepted: true },
      meta,
      at("2027-04-07"),
    );
  });
  it("adresse et e-mail des factures : changés sans signer, pour les prochaines factures seulement (C07-113)", async () => {
    const m = await member("Déménagement", "2027-05-01");
    await sign(m, "2027-03-05");
    await runBilling(at("2027-04-10"));
    const signed = (await db.select().from(schema.billingMandates))[0]!;
    const move = (over: object = {}, ctx = m.ctx) =>
      withTenant(m.org.id, () =>
        changeInvoiceContact(
          ctx,
          {
            companyId: m.companyId,
            address: " 8  rue Neuve ",
            postalCode: "69002",
            city: "Lyon",
            email: "Compta@Exemple.fr",
            ...over,
          },
          meta,
        ),
      );
    await expect(move({ email: "compta" })).rejects.toThrow("adresse e-mail");
    await expect(move({ postalCode: "97400" })).rejects.toThrow("outre-mer");
    await expect(move({}, { ...m.ctx, role: "admin" })).rejects.toThrow(PermissionDeniedError);
    const other = await member("Voisin", "2027-05-01");
    await expect(move({}, other.ctx)).rejects.toThrow("pas encore d'abonnement");

    await move();
    const now = (await db.select().from(schema.billingMandates))[0]!;
    expect(now).toMatchObject({
      address: "8 rue Neuve",
      postalCode: "69002",
      city: "Lyon",
      email: "compta@exemple.fr",
    });
    // Même mandat, même document signé, même compte : rien d'autre ne bouge.
    expect({ ...now, address: "", postalCode: "", city: "", email: "" }).toEqual({
      ...signed,
      address: "",
      postalCode: "",
      city: "",
      email: "",
    });
    const N = schema.notifications;
    const notices = () =>
      db
        .select()
        .from(N)
        .where(and(eq(N.organizationId, m.org.id), like(N.title, "Les factures ALTAIR%")));
    const count = (await notices()).length;
    expect(count).toBeGreaterThan(0);
    await move();
    expect(await notices()).toHaveLength(count);

    // Société renommée, même SIREN (C07-114).
    await db.update(schema.companies).set({ legalName: "SAS Nouveau nom" }).where(eq(schema.companies.id, m.companyId));
    await collect(admin, "2027-04-12", "2027-04-19");
    await runBilling(at("2027-05-10"));
    const [first, second] = await invoices(m);
    expect(first!.buyer).toMatchObject({
      name: "SAS Déménagement",
      address: "1 rue du Test",
      email: "patron@exemple.fr",
    });
    expect(second!.buyer).toMatchObject({
      name: "SAS Nouveau nom",
      address: "8 rue Neuve",
      city: "Lyon",
      email: "compta@exemple.fr",
    });
  });

  it("facture créée à minuit : l'e-mail attend 7 h, et le préavis compte depuis l'envoi (C16-175)", async () => {
    const m = await member("Nuit", "2027-05-01");
    await sign(m, "2027-03-05");
    await db.delete(schema.emailOutbox);
    process.env.ALTAIR_PUSH_NIGHT = "on";
    try {
      await runBilling(new Date("2027-04-09T22:15:00Z"));
    } finally {
      process.env.ALTAIR_PUSH_NIGHT = "off";
    }
    const seven = new Date("2027-04-10T05:00:00Z");
    const out = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.kind, "abonnement"));
    // Le contrat répond à la signature : lui seul n'attend pas.
    const [contract, rest] = [/est signé$/, /^(?!.*est signé$)/].map((r) => out.filter((x) => r.test(x.subject)));
    expect(contract!.map((x) => x.nextAttemptAt)).toEqual([null]);
    expect(rest!.length).toBeGreaterThan(0);
    for (const x of rest!) expect(x.nextAttemptAt, x.subject).toEqual(seven);
    expect((await invoices(m))[0]!.mailedAt).toEqual(seven);
  });

  it("seul le propriétaire signe ; un compte ne voit ni ne télécharge rien d'un autre", async () => {
    const [a, b] = [await member("IsoA", "2027-02-01"), await member("IsoB", "2027-02-01")];
    for (const role of ["manager", "director"] as const)
      await expect(memberBilling({ ...a.ctx, role } as never, "x@y.fr", at("2027-02-02"))).rejects.toBeInstanceOf(
        PermissionDeniedError,
      );
    await sign(a, "2027-02-02");
    await sign(b, "2027-02-02", { iban: IBANS[1]! });
    const [ia] = await invoices(a);
    expect(await memberInvoice(b.ctx, ia!.id)).toBeNull();
    expect((await memberInvoice(a.ctx, ia!.id))?.id).toBe(ia!.id);
    for (const T of [I, schema.billingMandates, schema.billingSubscriptions, schema.billingAccounts]) {
      const seen = await withTenant(b.org.id, () => db.select().from(T as typeof I));
      expect(seen.map((x) => x.organizationId)).toEqual([b.org.id]);
    }
    const [sa] = await db
      .select()
      .from(schema.billingSubscriptions)
      .where(eq(schema.billingSubscriptions.organizationId, a.org.id));
    await expect(setStop(b.ctx, sa!.id, true, meta, at("2027-02-03"))).rejects.toThrow(/introuvable/);
    await declareTransfer(b.ctx, ia!.id, at("2027-02-03"));
    expect((await invoices(a))[0]!.declaredAt).toBeNull();
    // Un membre n'a aucun geste de fondateur.
    await expect(markTransfer(a.userId, ia!.id, meta)).rejects.toThrow();
    await expect(createBatch(a.userId, meta)).rejects.toThrow();
  });
});

describe("payer", () => {
  it("un mois complet par prélèvement : facture le 10, une seule fois ; fichier ; payée ; accès continu", async () => {
    const m = await member("Mois", "2027-05-01");
    await sign(m, "2027-04-05");
    await runBilling(at("2027-04-09"));
    expect(await invoices(m)).toHaveLength(0);
    await Promise.all([runBilling(at("2027-04-10")), runBilling(at("2027-04-10"))]);
    await runBilling(at("2027-04-11"));
    const [i, ...rest] = await invoices(m);
    expect(rest).toEqual([]);
    expect(i).toMatchObject({
      status: "a-prelever",
      htCents: 24900,
      vatCents: 4980,
      ttcCents: 29880,
      periodStart: "2027-05-01",
      periodEnd: "2027-05-31",
      dueOn: "2027-04-15",
    });
    expect(i!.number).toMatch(/^ALT-2027-\d{4}$/);
    expect((await mails()).filter((s) => s.includes(i!.number))).toHaveLength(1);
    const twice = await Promise.allSettled([
      createBatch(admin, meta, at("2027-04-12")),
      createBatch(admin, meta, at("2027-04-12")),
    ]);
    expect(twice.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const [batch] = await db.select().from(schema.billingBatches);
    expect(batch).toMatchObject({ collectOn: "2027-04-15", count: 1, totalCents: 29880 });
    const { xml } = await batchXml(admin, batch!.id, meta);
    expect(xml).toContain(`<IBAN>${IBANS[0]}</IBAN>`);
    expect(xml).toContain(`<IBAN>${IBANS[3]}</IBAN>`);
    expect(xml).toContain("<ReqdColltnDt>2027-04-15</ReqdColltnDt>");
    // Déposée à la banque : ni virement, ni avoir, tant que le résultat n'est pas connu.
    await expect(markTransfer(admin, i!.id, meta, at("2027-04-12"))).rejects.toThrow(/fichier/);
    await expect(cancelInvoice(admin, i!.id, meta, at("2027-04-12"))).rejects.toThrow(/banque/);
    await expect(confirmBatch(admin, batch!.id, meta, at("2027-04-14"))).rejects.toThrow(/15 avril/);
    expect(await confirmBatch(admin, batch!.id, meta, at("2027-04-17"))).toBe(1);
    expect((await invoices(m))[0]).toMatchObject({ status: "payee", paidBy: "prelevement" });
    expect(await state(m, "2027-05-20")).toEqual({ kind: "abonne" });
    // Serveur arrêté deux mois : chaque mois sauté a sa facture.
    await runBilling(at("2027-07-10"));
    expect((await invoices(m)).map((x) => x.periodStart)).toEqual([
      "2027-05-01",
      "2027-06-01",
      "2027-07-01",
      "2027-08-01",
    ]);
  });
  it("fichier pas encore confirmé par le fondateur : le membre n'est jamais coupé", async () => {
    const m = await member("Attente", "2027-05-01");
    await sign(m, "2027-04-05");
    await runBilling(at("2027-04-10"));
    await createBatch(admin, meta, at("2027-04-12"));
    expect(await state(m, "2027-05-20")).toEqual({ kind: "abonne" });
    expect((await billingOverview(admin, at("2027-04-20"))).todo.map((t) => t.text).join()).toMatch(/confirmer/);
  });
  it("facture pas encore envoyée au membre : elle n'entre pas dans le fichier", async () => {
    const m = await member("Avis", "2027-05-01");
    await sign(m, "2027-04-05");
    await runBilling(at("2027-04-10"));
    await db.update(I).set({ mailedAt: null });
    await expect(createBatch(admin, meta, at("2027-04-12"))).rejects.toThrow(/Aucune facture/);
    expect(await debitsView(admin)).toMatchObject({ waiting: [], unsent: 1 });
    await runBilling(at("2027-04-13"));
    await createBatch(admin, meta, at("2027-04-13"));
    expect((await db.select().from(schema.billingBatches))[0]!.collectOn).toBe("2027-04-19");
    expect(m.org.id).toBeTruthy();
  });
  it("fichier refusé en entier par la banque : abandonné, puis un nouveau fichier avec une autre référence", async () => {
    await sign(await member("Abandon", "2027-05-01"), "2027-04-05");
    await runBilling(at("2027-04-10"));
    const a = await createBatch(admin, meta, at("2027-04-12"));
    expect(await dropBatch(admin, a.id, meta, at("2027-04-13"))).toBe(1);
    await expect(dropBatch(admin, a.id, meta, at("2027-04-13"))).rejects.toThrow(/abandonné/);
    await expect(batchXml(admin, a.id, meta)).rejects.toThrow(/abandonné/);
    const b = await createBatch(admin, meta, at("2027-04-12"));
    const refs = (await db.select().from(schema.billingBatches)).map((x) => x.reference);
    expect(new Set(refs).size).toBe(2);
    await confirmBatch(admin, b.id, meta, at("2027-04-16"));
    await expect(dropBatch(admin, b.id, meta, at("2027-04-16"))).rejects.toThrow(/déjà répondu/);
  });
  it("période gratuite finie : fermé, ouvert seulement quand le virement est reçu", async () => {
    const m = await member("Virement", "2027-05-01");
    expect(await state(m, "2027-05-04")).toEqual({ kind: "coupe", reason: "fin-gratuite" });
    const { toTransfer } = await sign(m, "2027-05-04");
    // Du 4 au 31 mai : 28 jours sur 31.
    expect(toTransfer.map((i) => [i.htCents, i.vatCents, i.ttcCents, i.periodEnd])).toEqual([
      [22490, 4498, 26988, "2027-05-31"],
    ]);
    expect(await state(m, "2027-05-04")).toEqual({ kind: "coupe", reason: "impaye" });
    const org = async () =>
      (await db.select().from(schema.organizations).where(eq(schema.organizations.id, m.org.id)))[0]!;
    expect((await org()).serviceStoppedAt).not.toBeNull();
    // Impayés : un virement annoncé passe devant les autres (C14-169).
    const autre = await member("Autre virement", "2027-05-01");
    const attendu = (await sign(autre, "2027-05-04")).toTransfer[0]!.id;
    await db.update(I).set({ periodStart: "2027-05-01" }).where(eq(I.id, attendu));
    const ordre = async () => (await unpaidView(admin)).owed.map((i) => i.id);
    expect(await ordre()).toEqual([attendu, toTransfer[0]!.id]);
    await declareTransfer(m.ctx, toTransfer[0]!.id, at("2027-05-04"));
    expect(await ordre()).toEqual([toTransfer[0]!.id, attendu]);
    // Le fondateur l'apprend tout de suite ; redit, rien de plus (C14-218).
    await declareTransfer(m.ctx, toTransfer[0]!.id, at("2027-05-04"));
    const told = await db
      .select({
        kind: schema.notifications.kind,
        title: schema.notifications.title,
        userId: schema.notifications.userId,
      })
      .from(schema.notifications)
      .where(sql`${schema.notifications.title} LIKE 'Virement %' AND ${schema.notifications.kind} LIKE 'client_%'`)
      .orderBy(schema.notifications.createdAt);
    expect(told).toEqual([
      { kind: "client_abonne", title: "Virement vient de s'abonner", userId: admin },
      { kind: "client_virement", title: "Virement annonce un virement", userId: admin },
    ]);
    expect((await state(m, "2027-05-04"))?.kind).toBe("coupe");
    // C07-185 : à la réouverture, les paiements faits pendant l'arrêt seront classés sans e-mail aux fournisseurs.
    const avis = schema.supplierPaymentNoticeSettings;
    const classes = async () =>
      (await db.select({ b: avis.baselineEstablishments }).from(avis).where(eq(avis.organizationId, m.org.id)))[0]!.b;
    await db.insert(avis).values({ organizationId: m.org.id, enabled: true, baselineEstablishments: [m.id] });
    await state(m, "2027-05-04");
    expect(await classes()).toEqual([m.id]);
    await markTransfer(admin, toTransfer[0]!.id, meta, at("2027-05-05"));
    expect(await classes()).toEqual([]);
    expect(await state(m, "2027-05-05")).toEqual({ kind: "abonne" });
    expect((await org()).serviceStoppedAt).toBeNull();
    await undoTransfer(admin, toTransfer[0]!.id, meta, at("2027-05-05"));
    expect((await state(m, "2027-05-05"))?.kind).toBe("coupe");
    await markTransfer(admin, toTransfer[0]!.id, meta, at("2027-05-05"));
    await expect(markTransfer(admin, toTransfer[0]!.id, meta, at("2027-05-05"))).rejects.toThrow();
    await runBilling(at("2027-05-10"));
    expect((await invoices(m)).at(-1)).toMatchObject({ status: "a-prelever", periodStart: "2027-06-01" });
  });
  it("un seul virement pour toutes les factures d'un client : payées ensemble, somme relue, voisin intact (C14-224)", async () => {
    const m = await member("Deux adresses", "2027-05-01", 2);
    const autre = await member("Voisin du virement", "2027-05-01");
    await sign(m, "2027-05-04");
    const page = (await withTenant(m.org.id, () => memberBilling(m.ctx, "patron@exemple.fr", at("2027-05-04"))))!;
    if (page.offer) await sign(m, "2027-05-04");
    await sign(autre, "2027-05-04");
    const dues = await invoices(m);
    expect(dues.length).toBeGreaterThan(1);
    const total = dues.reduce((n, i) => n + i.ttcCents, 0);
    const when = at("2027-05-05");
    await expect(markAllTransfers(m.userId, dues[0]!.id, total, meta, when)).rejects.toThrow();
    await expect(markAllTransfers(admin, dues[0]!.id, total - 1, meta, when)).rejects.toThrow(/a changé/);
    expect((await invoices(m)).every((i) => i.status === "a-regler")).toBe(true);
    expect(await markAllTransfers(admin, dues[0]!.id, total, meta, when)).toEqual({
      count: dues.length,
      ttcCents: total,
    });
    expect((await invoices(m)).map((i) => [i.status, i.paidBy])).toEqual(dues.map(() => ["payee", "virement"]));
    expect((await invoices(autre))[0]!.status).toBe("a-regler");
    expect(await state(m, "2027-05-05")).toEqual({ kind: "abonne" });
    await expect(markAllTransfers(admin, dues[0]!.id, total, meta, when)).rejects.toThrow(/a changé/);
  });
  it("refus de la banque : virement demandé, ouvert jusqu'au premier du mois, fermé ensuite, rouvert au paiement", async () => {
    const m = await member("Refus", "2027-05-01");
    await sign(m, "2027-04-05");
    await runBilling(at("2027-04-10"));
    const b = await createBatch(admin, meta, at("2027-04-12"));
    const [i] = await invoices(m);
    await expect(reportRefusal(admin, i!.id, "n'importe", meta, at("2027-04-16"))).rejects.toThrow();
    await reportRefusal(admin, i!.id, "provision", meta, at("2027-04-16"));
    expect(await confirmBatch(admin, b.id, meta, at("2027-04-17"))).toBe(0);
    expect(await state(m, "2027-04-30")).toMatchObject({
      kind: "impaye",
      why: "facture",
      until: parisMidnight("2027-05-01"),
    });
    expect(await state(m, "2027-05-01")).toEqual({ kind: "coupe", reason: "impaye" });
    await runBilling(at("2027-04-16"));
    await runBilling(at("2027-05-01"));
    const got = await mails();
    expect(got.filter((s) => s.includes("refusé"))).toHaveLength(1);
    expect(got.filter((s) => s.includes("accès est fermé"))).toHaveLength(1);
    // Fermé ou non, l'engagement court : le mois suivant est facturé.
    await runBilling(at("2027-05-10"));
    expect(await invoices(m)).toHaveLength(2);
    await markTransfer(admin, i!.id, meta, at("2027-05-11"));
    expect(await state(m, "2027-05-11")).toEqual({ kind: "abonne" });
  });
  it("facture payée ou abonnement signé avant le départ de l'e-mail : plus rien n'est réclamé (C16-290)", async () => {
    const m = await member("Payeur", "2027-05-01");
    await sign(m, "2027-04-05");
    await runBilling(at("2027-04-10"));
    await createBatch(admin, meta, at("2027-04-12"));
    const [i] = await invoices(m);
    await reportRefusal(admin, i!.id, "provision", meta, at("2027-04-16"));
    await runBilling(at("2027-04-16"));
    const O = schema.emailOutbox;
    const waiting = async () =>
      (
        await db
          .select()
          .from(O)
          .where(and(eq(O.kind, "abonnement"), eq(O.status, "en_attente")))
      ).map((x) => x.subject);
    await dropPastMails(P.org.id, db, at("2027-04-16"));
    const before = await waiting();
    expect(before).toContain("ALTAIR : votre prélèvement a été refusé");
    await markTransfer(admin, i!.id, meta, at("2027-04-16"));
    await dropPastMails(P.org.id, db, at("2027-04-16"));
    // La facture, le contrat et le merci partent toujours.
    expect(await waiting()).toEqual(before.filter((s) => s !== "ALTAIR : votre prélèvement a été refusé"));

    // Fin de la période gratuite : le propriétaire signe avant 7 h. Son autre compte, pas abonné, garde son rappel.
    await db.delete(O);
    const ending = "ALTAIR : votre accès devient payant le 1er juin 2027";
    const n = await member("Signe", "2027-06-01");
    const [{ email }] = (await db
      .select({ email: schema.users.email })
      .from(schema.users)
      .where(eq(schema.users.id, n.userId))) as [{ email: string }];
    const remind = () =>
      db.insert(O).values({ organizationId: P.org.id, kind: "abonnement", toEmail: email, subject: ending, text: "x" });
    await remind();
    await dropPastMails(P.org.id, db, new Date());
    expect(await waiting()).toEqual([ending]);
    await sign(n, "2027-05-25");
    await dropPastMails(P.org.id, db, new Date());
    expect(await waiting()).not.toContain(ending);
    const other = await member("Second", "2027-06-01");
    await db.insert(schema.memberships).values({ organizationId: other.org.id, userId: n.userId, role: "owner" });
    await remind();
    await dropPastMails(P.org.id, db, new Date());
    expect(await waiting()).toContain(ending);
  });
  it("compte bancaire fermé : la suite par virement, jusqu'à un nouvel IBAN ; le même IBAN ne remet pas à zéro", async () => {
    const m = await member("Clos", "2027-05-01", 2);
    await sign(m, "2027-04-05");
    await runBilling(at("2027-04-10"));
    const b = await createBatch(admin, meta, at("2027-04-12"));
    const [one, two] = await invoices(m);
    expect([one!.htCents, two!.htCents]).toEqual([21165, 21165]);
    const refusals = async () =>
      (await db.select().from(schema.billingMandates).where(eq(schema.billingMandates.organizationId, m.org.id))).map(
        (x) => x.refusals,
      );
    // Les deux restaurants refusés le même jour : un seul refus compté.
    await reportRefusal(admin, one!.id, "provision", meta, at("2027-04-16"));
    await reportRefusal(admin, two!.id, "provision", meta, at("2027-04-16"));
    expect(await refusals()).toEqual([1]);
    for (const x of [one!, two!]) await markTransfer(admin, x.id, meta, at("2027-04-20"));
    await runBilling(at("2027-05-10"));
    const b2 = await createBatch(admin, meta, at("2027-05-11"));
    const may = (await invoices(m)).slice(2);
    await reportRefusal(admin, may[0]!.id, "compte-clos", meta, at("2027-05-18"));
    // L'autre facture du fichier est passée : le compte reste noté fermé.
    await confirmBatch(admin, b2.id, meta, at("2027-05-19"));
    expect(await refusals()).toEqual([2]);
    await markTransfer(admin, may[0]!.id, meta, at("2027-05-20"));
    await runBilling(at("2027-06-10"));
    expect((await invoices(m)).slice(4).map((x) => x.status)).toEqual(["a-regler", "a-regler"]);
    await expect(
      changeIban(m.ctx, "P", { companyId: m.companyId, iban: IBANS[0]!, accepted: true }, meta, at("2027-06-11")),
    ).rejects.toThrow(/déjà/);
    await changeIban(m.ctx, "P", { companyId: m.companyId, iban: IBANS[2]!, accepted: true }, meta, at("2027-06-11"));
    await runBilling(at("2027-07-10"));
    expect((await invoices(m)).slice(6).map((x) => x.status)).toEqual(["a-prelever", "a-prelever"]);
    const b3 = await createBatch(admin, meta, at("2027-07-12"));
    expect((await batchXml(admin, b3.id, meta)).xml.split(IBANS[2]!)).toHaveLength(3);
    expect(b.count).toBe(2);
  });
  it("prélèvement contesté après avoir été payé : la facture redevient due et l'accès se ferme tout de suite", async () => {
    const m = await member("Conteste", "2027-05-01");
    await sign(m, "2027-04-05");
    await runBilling(at("2027-04-10"));
    await collect(admin, "2027-04-12", "2027-04-17");
    const [i] = await invoices(m);
    await reportRefusal(admin, i!.id, "conteste", meta, at("2027-05-20"));
    expect(await state(m, "2027-05-20")).toEqual({ kind: "coupe", reason: "impaye" });
  });
  it("annulation : un avoir du même montant, numéros sans trou, le mois n'est pas refacturé", async () => {
    const m = await member("Avoir", "2027-05-01");
    await sign(m, "2027-04-05");
    await runBilling(at("2027-04-10"));
    const [i] = await invoices(m);
    await cancelInvoice(admin, i!.id, meta, at("2027-04-11"));
    await expect(cancelInvoice(admin, i!.id, meta, at("2027-04-11"))).rejects.toThrow(/déjà/);
    await runBilling(at("2027-04-12"));
    const all = await invoices(m);
    expect(all.map((x) => [x.kind, x.status, x.ttcCents])).toEqual([
      ["facture", "annulee", 29880],
      ["avoir", "payee", -29880],
    ]);
    const n = all.map((x) => Number(x.number.slice(-4)));
    expect(n[1]! - n[0]!).toBe(1);
    await expect(cancelInvoice(admin, all[1]!.id, meta)).rejects.toThrow();
    const [mandate] = await db.select().from(schema.billingMandates);
    for (const x of all) expect((await pdfOfInvoice(x, mandate!, null)).length).toBeGreaterThan(1000);
    expect((await invoicePdf({ ...i!, payment: { status: "", box: null } })).length).toBeGreaterThan(1000);
  });
});

describe("plusieurs restaurants", () => {
  it("restaurant ajouté : quatorze jours pour l'abonner, sept pour le premier virement, remise sur les deux", async () => {
    const m = await member("Groupe", "2027-05-01");
    await sign(m, "2027-04-05");
    await runBilling(at("2027-04-10"));
    await collect(admin, "2027-04-12", "2027-04-17");
    const second = await place(m, "Groupe bis", m.companyId);
    await runBilling(at("2027-05-02"));
    expect(await state(m, "2027-05-03")).toMatchObject({ kind: "impaye", why: "etablissement" });
    expect(await state(m, "2027-05-17")).toEqual({ kind: "coupe", reason: "etablissement" });
    // L'IBAN laissé vide garde celui déjà signé.
    const { toTransfer } = await sign(m, "2027-05-04", { iban: "" });
    expect(toTransfer.map((x) => x.place)).toEqual(["Groupe bis"]);
    expect(await state(m, "2027-05-10")).toMatchObject({
      kind: "impaye",
      why: "facture",
      until: parisMidnight("2027-05-11"),
    });
    expect((await state(m, "2027-05-11"))?.kind).toBe("coupe");
    await markTransfer(admin, toTransfer[0]!.id, meta, at("2027-05-06"));
    await runBilling(at("2027-05-10"));
    expect((await invoices(m)).slice(-2).map((x) => x.htCents)).toEqual([21165, 21165]);
    // Un des deux s'arrête : la remise s'arrête avec lui, pas un mois plus tard.
    const [old, added] = await db
      .select()
      .from(schema.billingSubscriptions)
      .where(eq(schema.billingSubscriptions.organizationId, m.org.id))
      .orderBy(schema.billingSubscriptions.createdAt);
    expect(added!.establishmentId).toBe(second.id);
    await db
      .update(schema.billingSubscriptions)
      .set({ endsOn: "2027-06-30" })
      .where(eq(schema.billingSubscriptions.id, added!.id));
    await runBilling(at("2027-06-10"));
    const july = (await invoices(m)).filter((x) => x.periodStart === "2027-07-01");
    expect(july.map((x) => [x.subscriptionId, x.htCents])).toEqual([[old!.id, 24900]]);
  });
  it("un restaurant abonné sur deux pendant la période gratuite : ouvert jusqu'au bout, e-mails à la bonne date", async () => {
    const m = await member("Avance", "2027-03-01");
    await place(m, "Avance bis");
    await sign(m, "2026-12-26");
    await runBilling(at("2026-12-26"));
    const end = parisMidnight("2027-03-01");
    expect(await state(m, "2026-12-27")).toMatchObject({ kind: "impaye", why: "etablissement", until: end });
    await runBilling(at("2027-01-10"));
    const marks = async () => {
      const B = schema.billingAccounts;
      const [a] = await db.select({ r: B.reminders }).from(B).where(eq(B.organizationId, m.org.id));
      return Object.keys(a!.r).filter((k) => k.startsWith("sans-abonnement"));
    };
    expect(await marks()).toEqual(["sans-abonnement:2026-12-26"]);
    expect((await state(m, "2027-02-28"))?.kind).toBe("impaye");
    await runBilling(at("2027-02-27"));
    expect(await marks()).toContain("sans-abonnement-rappel:2026-12-26");
    expect((await state(m, "2027-03-02"))?.kind).toBe("coupe");
  });
  it("deux sociétés : un mandat et une facture au nom de chacune", async () => {
    const m = await member("Holding", "2027-05-01");
    await place(m, "Filiale");
    await sign(m, "2027-04-05");
    await sign(m, "2027-04-05", { iban: IBANS[1]! });
    await runBilling(at("2027-04-10"));
    expect((await invoices(m)).map((x) => [x.buyer.name, x.htCents])).toEqual([
      ["SAS Holding", 21165],
      ["SAS Filiale", 21165],
    ]);
  });
});

describe("engagement d'un an", () => {
  it("prévenu deux mois avant : repris pour un an ; arrêt demandé à temps : fini à la date, puis fermé", async () => {
    const [keep, stop] = [await member("Garde", "2027-05-01"), await member("Arrete", "2027-05-01")];
    await sign(keep, "2027-04-05");
    await sign(stop, "2027-04-05", { iban: IBANS[1]! });
    const sub = async (m: Tenant) =>
      (
        await db
          .select()
          .from(schema.billingSubscriptions)
          .where(eq(schema.billingSubscriptions.organizationId, m.org.id))
      )[0]!;
    await db.update(schema.billingSubscriptions).set({ invoicedUntil: "2028-03-31" });
    await runBilling(at("2028-02-01"));
    expect(
      (await mails()).filter((s) => s.includes(`reprend pour un an après le ${dayFr("2028-04-30")}`)),
    ).toHaveLength(2);
    expect(await setStop(stop.ctx, (await sub(stop)).id, true, meta, at("2028-03-31"))).toBe("2028-04-30");
    // Trop tard pour l'autre : un arrêt demandé en avril vaut pour l'année suivante, et se retire.
    expect(await setStop(keep.ctx, (await sub(keep)).id, true, meta, at("2028-04-01"))).toBe("2029-04-30");
    expect(await setStop(keep.ctx, (await sub(keep)).id, false, meta, at("2028-04-02"))).toBeNull();
    await runBilling(at("2028-04-10"));
    expect(await invoices(keep)).toHaveLength(2);
    expect((await invoices(stop)).map((x) => x.periodStart)).toEqual(["2028-04-01"]);
    await collect(admin, "2028-04-11", "2028-04-20");
    expect(await state(stop, "2028-04-30")).toMatchObject({ kind: "abonne" });
    await runBilling(at("2028-05-01"));
    expect((await sub(keep)).engagedUntil).toBe("2029-04-30");
    expect((await sub(stop)).endedAt).not.toBeNull();
    expect(await state(stop, "2028-05-01")).toEqual({ kind: "coupe", reason: "resilie" });
    // L'autorisation s'arrête avec l'abonnement, une fois tout réglé : le délai d'effacement de l'IBAN démarre (C07-118).
    const M = schema.billingMandates;
    const mandateEnd = async (m: Tenant) =>
      (await db.select({ e: M.endedAt }).from(M).where(eq(M.organizationId, m.org.id)))[0]!.e;
    await db.update(I).set({ status: "a-regler" }).where(eq(I.accountRef, stop.org.id));
    await runBilling(at("2028-05-02"));
    expect(await mandateEnd(stop)).toBeNull();
    await db.update(I).set({ status: "payee" }).where(eq(I.accountRef, stop.org.id));
    await runBilling(at("2028-05-02"));
    expect(await mandateEnd(stop)).toEqual(at("2028-05-02"));
    expect(await mandateEnd(keep)).toBeNull();
    // Se réabonner : premier mois par virement, nouvel engagement.
    await sign(stop, "2028-05-03", { iban: IBANS[1]! });
    expect((await state(stop, "2028-05-03"))?.kind).toBe("coupe");
  });
  it("rappel jamais parti : de mois en mois, arrêt à la fin du mois payé", async () => {
    const m = await member("Oubli", "2027-05-01");
    await sign(m, "2027-04-05");
    await db.update(schema.billingSubscriptions).set({ invoicedUntil: "2028-04-30" });
    await runBilling(at("2028-05-02"));
    const [s] = await db.select().from(schema.billingSubscriptions);
    expect(s!.engagedUntil).toBe("2028-05-31");
    expect(await setStop(m.ctx, s!.id, true, meta, at("2028-05-03"))).toBe("2028-05-31");
  });
  it("compte ou restaurant abonné : pas de suppression pour échapper à l'engagement ; accord du fondateur possible", async () => {
    const m = await member("Fuite", "2027-05-01");
    await sign(m, "2027-04-05");
    await markArchivesTaken();
    await expect(assertNoSubscription(db, m.org.id, (x) => new Error(x), [m.id], at("2027-04-06"))).rejects.toThrow(
      /court jusqu'au/,
    );
    // Offre masquée : la page Abonnement n'existe plus pour demander l'arrêt, la suppression n'y renvoie donc pas (C07-196).
    vi.stubEnv("ALTAIR_OFFRE_PAYANTE", "");
    await expect(
      assertNoSubscription(db, m.org.id, (x) => new Error(x), [m.id], at("2027-04-06")),
    ).resolves.toBeUndefined();
    vi.stubEnv("ALTAIR_OFFRE_PAYANTE", "1");
    await expect(
      requestAccountClosure(
        m.ctx,
        { confirmation: m.org.name, reason: "", password: "MotDePasseTest-123" } as never,
        meta as never,
      ),
    ).rejects.toThrow();
    const [s] = await db.select().from(schema.billingSubscriptions);
    await stopNow(admin, m.org.id, s!.id, meta, db, at("2027-04-06"));
    await expect(
      assertNoSubscription(db, m.org.id, (x) => new Error(x), [m.id], at("2027-04-06")),
    ).resolves.toBeUndefined();
  });
});

describe("cas du fondateur", () => {
  it("restaurant créé par erreur : l'accès fermé, le supprimer suffit à rouvrir ; un restaurant abonné reste, sa société aussi", async () => {
    // La suppression lit l'heure du serveur : tout part d'aujourd'hui.
    const today = parisDay(new Date());
    const now = new Date();
    const m = await member("Erreur", "2026-01-01");
    const { toTransfer } = await sign(m, today);
    await markTransfer(admin, toTransfer[0]!.id, meta, now);
    const [first] = await db.select().from(schema.companies).where(eq(schema.companies.id, m.companyId));
    const extra = await place(m, "Doublon");
    await db
      .update(schema.billingAccounts)
      .set({ missingSince: new Date(now.getTime() - 20 * 86_400_000) })
      .where(eq(schema.billingAccounts.organizationId, m.org.id));
    await db.update(schema.organizations).set({ serviceStoppedAt: now }).where(eq(schema.organizations.id, m.org.id));
    expect(await accountBillingState(m.org, now)).toEqual({ kind: "coupe", reason: "etablissement" });
    await markArchivesTaken();

    // L'engagement tient, par le restaurant comme par sa société (C07-116), et la page le dit avant l'archive (C07-117).
    const as = <T>(fn: () => Promise<T>) => withTenant(m.org.id, fn);
    await expect(
      as(() => deleteEstablishment(m.ctx, { establishmentId: m.id, confirmName: "Erreur" })),
    ).rejects.toThrow(/court jusqu'au/);
    await expect(
      as(() => deleteCompany(m.ctx, { companyId: m.companyId, confirmName: first!.legalName })),
    ).rejects.toThrow(/court jusqu'au/);
    expect((await as(() => previewCompanyDeletion(m.ctx, m.companyId))).subscription).toMatch(/court jusqu'au/);
    expect((await as(() => previewEstablishmentDeletion(m.ctx, m.id))).subscription).toMatch(/court jusqu'au/);
    expect(await as(() => closureBlockedBy(m.ctx))).toMatch(/court jusqu'au/);

    // C07-115 : le doublon part, l'accès rouvre dans la foulée.
    expect((await as(() => previewEstablishmentDeletion(m.ctx, extra.id))).subscription).toBeNull();
    await as(() => deleteEstablishment(m.ctx, { establishmentId: extra.id, confirmName: "Doublon" }));
    expect(await accountBillingState(m.org, now)).toEqual({ kind: "abonne" });
    const [o] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, m.org.id));
    expect(o!.serviceStoppedAt).toBeNull();
  });
  it("ancienne dette : la même société ne se réabonne pas ailleurs, sauf facture réglée ou accord", async () => {
    const a = await member("Dette", "2027-05-01");
    const { toTransfer } = await sign(a, "2027-05-02");
    const [c] = await db.select().from(schema.companies).where(eq(schema.companies.id, a.companyId));
    const b = await member("Nouveau", "2027-05-01");
    await db.update(schema.companies).set({ siren: c!.siren }).where(eq(schema.companies.id, b.companyId));
    await expect(sign(b, "2027-05-03")).rejects.toThrow(/^Nous devons vérifier un point avant d'abonner cette société/);
    expect((await memberBilling(b.ctx, "x@y.fr", at("2027-05-03")))!.blockedByDebt).toBe(true);
    expect((await clientBilling(admin, b.org.id, db, at("2027-05-03")))!.formerDebt).toBe(true);
    await markTransfer(admin, toTransfer[0]!.id, meta, at("2027-05-04"));
    expect((await memberBilling(b.ctx, "x@y.fr", at("2027-05-04")))!.blockedByDebt).toBe(false);
    await undoTransfer(admin, toTransfer[0]!.id, meta, at("2027-05-04"));
    await allowDespiteDebt(admin, b.org.id, meta, db, at("2027-05-05"));
    expect((await sign(b, "2027-05-05")).toTransfer).toHaveLength(1);
  });
  it("compte supprimé : facture et mandat détachés, avis et avoir envoyés quand même, somme due toujours comptée", async () => {
    const m = await member("Parti", "2027-05-01");
    await sign(m, "2027-04-05");
    const signed = await db
      .select()
      .from(schema.billingMandates)
      .where(
        eq(schema.billingMandates.rum, (await clientBilling(admin, m.org.id, db, at("2027-04-05")))!.mandates[0]!.rum),
      );
    await db.transaction((tx) => issueDue(tx, m.org.id, at("2027-04-10")));
    const [unsent] = await invoices(m);
    expect(unsent!.mailedAt).toBeNull();
    expect(await billingBeforeDeletion(admin, m.org.id, db, at("2027-04-10"))).toEqual({
      live: 1,
      invoices: 1,
      ttcCents: unsent!.ttcCents,
    });
    await deleteClientNow(admin, { organizationId: m.org.id, confirmName: m.org.name }, meta);
    const [kept] = await invoices(m);
    expect(kept).toMatchObject({ organizationId: null, accountRef: m.org.id, status: "a-prelever" });

    expect((await runBilling(at("2027-04-11"))).failed).toBe(0);
    const [mandate] = await db
      .select()
      .from(schema.billingMandates)
      .where(eq(schema.billingMandates.id, signed[0]!.id));
    expect(mandate!.organizationId).toBeNull();
    expect(mandate!.endedAt).not.toBeNull();
    const sent = await db
      .select()
      .from(schema.emailOutbox)
      .where(like(schema.emailOutbox.subject, `%${kept!.number}%`));
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).not.toContain("/administration/abonnement");
    expect((await debitsView(admin)).unsent).toBe(0);

    // Le mandat fermé sert encore à la dernière facture, puis le refus se voit dans l'Admin.
    const b = await createBatch(admin, meta, at("2027-04-12"));
    expect((await batchXml(admin, b.id, meta)).xml).toContain(mandate!.rum);
    await reportRefusal(admin, kept!.id, "provision", meta, at("2027-04-19"));
    const o = await billingOverview(admin, at("2027-04-19"));
    expect(o.members.some((x) => x.id === m.org.id)).toBe(false);
    expect(o.owedTtc).toBe(kept!.ttcCents);
    await cancelInvoice(admin, kept!.id, meta, at("2027-04-20"));
    await runBilling(at("2027-04-20"));
    expect(await mails()).toEqual(expect.arrayContaining([expect.stringContaining("avoir")]));
  });
  it("revenus : payants et signés à part, essais, mois tirés des factures, même après la suppression du client", async () => {
    const m = await member("Revenus", "2027-05-01", 2);
    await sign(m, "2027-04-05");
    await member("Essai en cours", "2027-08-01");
    await member("Essai fini", "2027-04-01");
    const free = await billingRevenue(admin, db, at("2027-04-05"));
    // Deux restaurants : 15 % de remise, 211,65 € chacun.
    expect(free).toMatchObject({
      open: true,
      paying: { places: 0, ht: 0 },
      upcoming: { places: 2, ht: 42330 },
      trials: { running: 1, subscribed: 1, ended: 1, rate: 50 },
    });
    await runBilling(at("2027-04-10"));
    await collect(admin, "2027-04-12", "2027-04-19");
    const may = await billingRevenue(admin, db, at("2027-05-03"));
    expect(may.paying).toEqual({ places: 2, ht: 42330 });
    expect(may.months.at(-2)).toEqual({
      month: "2027-04",
      billedHt: 42330,
      receivedTtc: 50796,
      places: 0,
      joined: 0,
      left: 0,
    });
    expect(may.months.at(-1)).toMatchObject({ month: "2027-05", billedHt: 0, places: 2, joined: 2, left: 0 });
    expect(revenueCsv(may)).toContain("2027-04;423,30;507,96;0;0;0");
    expect(revenueCsv(may)).toContain("Revenu annuel récurrent HT (€);5079,60");

    await deleteClientNow(admin, { organizationId: m.org.id, confirmName: m.org.name }, meta);
    const june = await billingRevenue(admin, db, at("2027-06-03"));
    expect(june.paying.places).toBe(0);
    expect(june.months.at(-3)!.receivedTtc).toBe(50796);
    expect(june.months.at(-1)).toMatchObject({ month: "2027-06", places: 0, left: 2 });
    await expect(billingRevenue(m.userId)).rejects.toThrow();
  });
  it("revenus : un avoir se retire du facturé, la facture annulée ne compte plus", () => {
    const base = {
      subscriptionId: "s",
      issuedOn: "2027-04-10",
      periodStart: "2027-05-01",
      periodEnd: "2027-05-31",
      htCents: 24900,
      ttcCents: 29880,
      paidAt: at("2027-04-20"),
    };
    const rows = revenueByMonth(
      [
        { ...base, kind: "facture", status: "annulee" },
        {
          ...base,
          kind: "avoir",
          status: "payee",
          issuedOn: "2027-05-02",
          htCents: -24900,
          ttcCents: -29880,
          paidAt: null,
        },
      ],
      "2027-05-20",
    );
    expect(rows.slice(-2)).toEqual([
      { month: "2027-04", billedHt: 24900, receivedTtc: 0, places: 0, joined: 0, left: 0 },
      { month: "2027-05", billedHt: -24900, receivedTtc: 0, places: 0, joined: 0, left: 0 },
    ]);
  });
  it("factures du mois pour le comptable : avoir, paiement et total, client supprimé compris, tracé au journal (C14-165)", async () => {
    const a = await member("Comptable", "2027-05-01");
    await sign(a, "2027-04-05");
    const b = await member("Annulée", "2027-05-01");
    await sign(b, "2027-04-05");
    await runBilling(at("2027-04-10"));
    const [ko] = (await db.select().from(schema.billingInvoices)).filter((i) => i.organizationId === b.org.id);
    await cancelInvoice(admin, ko!.id, meta, at("2027-04-11"));
    await collect(admin, "2027-04-12", "2027-04-19");
    await deleteClientNow(admin, { organizationId: a.org.id, confirmName: a.org.name }, meta);
    expect(await invoiceMonths(admin)).toEqual(["2027-04"]);
    const { fileName, body } = await invoicesCsv(admin, "2027-04", meta);
    expect(fileName).toBe("altair-factures-2027-04.csv");
    const lines = body.split("\r\n");
    expect(lines).toHaveLength(5);
    expect(lines.filter((l) => l.includes(";Avoir;"))).toHaveLength(1);
    expect(body).toContain(";-249,00;-49,80;-298,80;Avoir émis;;");
    expect(body).toMatch(/;249,00;49,80;298,80;Payée;19\/04\/2027;Prélèvement/);
    expect(lines.at(-1)).toBe("Total du mois;;;;;;;;249,00;49,80;298,80");
    await expect(invoicesCsv(admin, "2027-03", meta)).rejects.toThrow("Aucune facture");
    await expect(invoicesCsv(admin, "2027-13", meta)).rejects.toThrow("Choisissez un mois");
    await expect(invoicesCsv(b.userId, "2027-04", meta)).rejects.toThrow();
    await expect(invoiceMonths(b.userId)).rejects.toThrow();
    // Journal : les gestes d'un côté, avec la facture ou le fichier concerné ; les lectures de l'autre (C14-163).
    const gestes = await adminJournal(admin, { kind: "abonnements" });
    expect(gestes.lines.map((l) => l.label)).not.toContain("Fichier de prélèvements consulté");
    expect(gestes.lines.find((l) => l.label.includes("avoir"))!.detail).toContain(`Facture ${ko!.number}`);
    expect(gestes.lines.find((l) => l.label === "Fichier de prélèvements créé")!.detail).toMatch(
      /, 1 prélèvement, 298,80/,
    );
    expect(gestes.lines.find((l) => l.label === "Fichier de prélèvements créé")!.href).toMatch(
      /^\/plateforme\/abonnements\/prelevements\/[0-9a-f-]{36}$/,
    );
    const lus = await adminJournal(admin, { kind: "consultations" });
    expect(lus.lines[0]).toMatchObject({ label: "Factures d'ALTAIR téléchargées", detail: fileName });
  });
  it("une anomalie à vérifier passe en tête de la liste des membres", async () => {
    await member("Aaa calme", "2027-05-01");
    const z = await member("Zzz anomalie", "2027-05-01");
    await db
      .update(schema.billingAccounts)
      .set({ alert: "Une facture manque." })
      .where(eq(schema.billingAccounts.organizationId, z.org.id));
    expect((await billingOverview(admin, at("2027-04-05"))).members[0]!.id).toBe(z.org.id);
  });
  it("compte suspendu : ses mois ne sont jamais facturés ; période gratuite prolongée d'un geste", async () => {
    const m = await member("Suspendu", "2027-05-01");
    await sign(m, "2027-04-05");
    await db
      .update(schema.organizations)
      .set({ suspendedAt: at("2027-04-08") })
      .where(eq(schema.organizations.id, m.org.id));
    await runBilling(at("2027-04-10"));
    await runBilling(at("2027-05-20"));
    expect(await invoices(m)).toEqual([]);
    // C14-268 : l'Admin ne compte pas ce que personne ne paiera, comme les Chiffres clés.
    const paused = await billingOverview(admin, at("2027-05-20"));
    expect(paused.members.find((x) => x.id === m.org.id)).toMatchObject({ suspended: true, state: { kind: "abonne" } });
    const others = paused.members.filter((x) => !x.suspended);
    expect(paused.places).toBe(others.reduce((n, x) => n + x.live.length, 0));
    expect(paused.monthlyHt).toBe(others.reduce((n, x) => n + x.monthlyHt, 0));
    await db.update(schema.organizations).set({ suspendedAt: null }).where(eq(schema.organizations.id, m.org.id));
    await runBilling(at("2027-06-10"));
    expect((await invoices(m)).map((x) => x.periodStart)).toEqual(["2027-06-01", "2027-07-01"]);
    const free = await member("Geste", "2027-05-01");
    await setFreeUntil(admin, free.org.id, "2027-07-15", meta, db, at("2027-05-10"));
    expect(await state(free, "2027-07-31")).toMatchObject({ kind: "gratuit" });
    expect(() => setFreeUntil(admin, free.org.id, "2037-07-15", meta, db, at("2027-05-10"))).toThrow(/un an/);
  });
  it("direction transférée : l'avis dit quel compte bancaire reste prélevé, et rien sans abonnement (C14-267)", async () => {
    const m = await member("Vendu", "2027-05-01");
    expect(await debitStaysNote(db, m.org.id, at("2027-04-05"))).toBe("");
    await sign(m, "2027-04-05");
    const note = await debitStaysNote(db, m.org.id, at("2027-04-06"));
    expect(note).toContain(`IBAN ···· ${IBANS[0]!.replaceAll(" ", "").slice(-4)}`);
    expect(note).toContain("SAS Vendu");
    expect(note).not.toContain(IBANS[0]!.replaceAll(" ", ""));
    const [s] = await db
      .select()
      .from(schema.billingSubscriptions)
      .where(eq(schema.billingSubscriptions.organizationId, m.org.id));
    await stopNow(admin, m.org.id, s!.id, meta, db, at("2027-04-07"));
    expect(await debitStaysNote(db, m.org.id, at("2027-04-08"))).toBe("");
  });
  it("e-mail de connexion corrigé : les prochaines factures suivent, pas celles d'un comptable (C14-270)", async () => {
    const m = await member("Mal tapé", "2027-05-01");
    await sign(m, "2027-04-05", { email: "compta@exemple.fr" });
    const M = schema.billingMandates;
    const email = async () => (await db.select().from(M).where(eq(M.organizationId, m.org.id)))[0]!.email;
    const fix = (to: string) =>
      db
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, m.userId))
        .then(([x]) =>
          replaceEmailByAltair(
            { id: m.userId, email: x!.email, organizationId: m.org.id, unconfirmed: false },
            { email: to, reason: "appel du patron", adminUserId: admin, ip: null },
          ),
        );
    await fix("nouveau1@exemple.fr");
    expect(await email()).toBe("compta@exemple.fr");
    await db.update(M).set({ email: "nouveau1@exemple.fr" }).where(eq(M.organizationId, m.org.id));
    await fix("nouveau2@exemple.fr");
    expect(await email()).toBe("nouveau2@exemple.fr");
    const [line] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, m.org.id), eq(schema.auditLog.action, "billing.contact_changed")));
    expect(line!.userId).toBe(admin);
  });
  it("fin de période jamais annoncée : pas de fermeture surprise, la date est repoussée une seule fois", async () => {
    const m = await member("Surprise", "2027-05-01");
    await db.update(schema.billingAccounts).set({ reminders: {} });
    await runBilling(at("2027-06-05"));
    const a = await accountRow(m);
    expect(parisDay(a.freeUntil)).toBe("2027-07-01");
    expect((await state(m, "2027-06-05"))?.kind).toBe("gratuit");
    await runBilling(at("2027-07-01"));
    expect(await state(m, "2027-07-01")).toEqual({ kind: "coupe", reason: "fin-gratuite" });
  });
});

/** Réponse de GET /me ; `status` autre que 200 : clé refusée. */
const me = (company: Record<string, unknown>, scopes: string[] = [], status = 200) => ({
  pennylane: (async () =>
    new Response(JSON.stringify({ company: { id: 1, name: "AJM", reg_no: "980376040", ...company }, scopes }), {
      status,
    })) as never,
});

describe("facture électronique", () => {
  it("clé essayée avant d'être gardée : refusée, sans droits ou d'une autre société, rien ne change ; elle se retire (C14-174, C14-175)", async () => {
    const base = { creditorId: ICS, iban: "", fileVersion: "08", pennylaneToken: "" };
    const save = (token: string, io = {}) =>
      saveSettings(admin, { ...base, pennylaneToken: token }, meta, db, new Date(), io);
    const kept = async () => (await settingsView(admin))!.pennylane;
    await saveSettings(admin, { ...base, removePennylane: true }, meta);
    const key = "jeton-de-test-pennylane-0002";
    const all = ["customers:all", "customer_invoices:all", "file_attachments:all"];
    await expect(save(key, me({}, [], 401))).rejects.toThrow(/refusée par Pennylane/);
    await expect(save(key, me({ name: "Restaurant fictif", reg_no: "123456789" }, all))).rejects.toThrow(
      /celle de « Restaurant fictif »/,
    );
    await expect(save(key, me({}, ["customers:all", "customer_invoices:readonly"]))).rejects.toThrow(
      /factures clients, fichiers/,
    );
    expect(await kept()).toBe(false);
    expect(await save(key, me({ reg_no: "980 376 040 00012" }, all))).toEqual({ opened: false, pennylane: "AJM" });
    expect(await kept()).toBe(true);
    await save("");
    expect(await kept()).toBe(true);
    await saveSettings(admin, { ...base, removePennylane: true }, meta);
    expect(await kept()).toBe(false);
  });
  it("déposée une fois dans Pennylane, transmise, suivie ; une panne se rattrape sans doublon", async () => {
    await saveSettings(
      admin,
      { creditorId: ICS, iban: "", fileVersion: "08", pennylaneToken: "jeton-de-test-pennylane-0001" },
      meta,
      db,
      new Date(),
      me({}),
    );
    const m = await member("Electronique", "2027-05-01");
    await sign(m, "2027-04-05");
    await runBilling(at("2027-04-10"));
    const [i] = await invoices(m);
    const seen: string[] = [];
    const book: { id: number; external_reference: string }[] = [];
    let status: string | null = null;
    let down = true;
    const json = (x: unknown, s = 200) =>
      new Response(JSON.stringify(x), { status: s, headers: { "Content-Type": "application/json" } });
    const pennylane = async (url: string | URL | Request, init?: RequestInit) => {
      const u = new URL(String(url));
      const path = u.pathname.replace(/^.*\/v2/, "");
      const method = init?.method ?? "GET";
      seen.push(`${method} ${path}`);
      if (down) return json({ error: "panne" }, 500);
      if (method === "GET" && path === "/customer_invoices")
        return json({ items: book, has_more: false, next_cursor: null });
      if (method === "GET" && path === "/customers") return json({ items: [], has_more: false, next_cursor: null });
      if (path === "/company_customers") return json({ id: 7 }, 201);
      if (path === "/file_attachments") return json({ id: 8 }, 201);
      if (path === "/customer_invoices/import") {
        book.push({ id: 9, external_reference: i!.number });
        return json({ id: 9 }, 201);
      }
      if (path.endsWith("/send_to_pa")) {
        status = "submitted";
        return new Response(null, { status: 204 });
      }
      return json({ id: 9, e_invoicing: status && { status, reason: null } });
    };
    const io = { pennylane: pennylane as never };
    expect(await runEinvoices(at("2027-04-10"), db, io)).toEqual({ sent: 0, failed: 1 });
    down = false;
    await runEinvoices(at("2027-04-11"), db, io);
    expect(await runEinvoices(at("2027-04-12"), db, io)).toEqual({ sent: 1, failed: 0 });
    status = "approved";
    await runEinvoices(at("2027-04-13"), db, io);
    const n = seen.length;
    await runEinvoices(at("2027-04-20"), db, io);
    expect(seen).toHaveLength(n);
    expect(seen.filter((x) => x === "POST /customer_invoices/import")).toHaveLength(1);
    const [done] = await db
      .select()
      .from(I)
      .where(and(eq(I.id, i!.id)));
    expect(done).toMatchObject({ pennylaneId: 9, einvoiceStatus: "approved", einvoiceError: null });
  });
  it("facture refusée par la messagerie du membre : le fondateur et le propriétaire l'apprennent, le voisin non (C16-159)", async () => {
    const [m, other] = [await member("Refus", "2027-05-01"), await member("Voisin", "2027-05-01")];
    const email = "compta@refus-definitif.invalid";
    await sign(m, "2027-04-05", { email });
    await sign(other, "2027-04-05");
    const X = schema.emailOutbox;
    await db.delete(X);
    await runBilling(at("2027-04-20"));
    const [i] = await invoices(m);
    // Dates du test en 2027 : l'envoi, lui, se fait à l'heure réelle.
    await db.update(X).set({ createdAt: new Date() });
    // Comme « Renvoyer » sur la page des e-mails : la requête est liée à la société de l'éditeur (C13-221).
    await withTenant(P.org.id, () => deliverOutbox(P.org.id));
    const refused = await db.select().from(X).where(eq(X.toEmail, email));
    expect(refused.length).toBeGreaterThan(0);
    expect(refused.every((x) => x.status === "echec")).toBe(true);
    expect(refused.some((x) => x.subject.includes(i!.number))).toBe(true);
    const alertOf = async (t: Tenant) =>
      (
        await db
          .select({ alert: schema.billingAccounts.alert })
          .from(schema.billingAccounts)
          .where(eq(schema.billingAccounts.organizationId, t.org.id))
      )[0]!.alert;
    expect(await alertOf(m)).toContain(`facture ${i!.number}`);
    expect(await alertOf(m)).toContain("avant tout prélèvement");
    expect(await alertOf(other)).toBeNull();
    const N = schema.notifications;
    const bell = await db
      .select({ org: N.organizationId, user: N.userId, body: N.body, href: N.href })
      .from(N)
      .where(and(eq(N.kind, "abonnement_non_remis"), isNull(N.readAt)));
    expect(bell).toMatchObject([{ org: m.org.id, user: m.userId, href: "/administration/abonnement" }]);
    expect(bell[0]!.body).not.toContain(email);
  });
});
