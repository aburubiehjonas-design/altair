import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { addDays } from "@/lib/finance";
import type { Fetcher } from "@/lib/pennylane/client";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import { syncPennylane } from "@/lib/services/finance/pennylane";
import { scheduleAutoReplies } from "@/lib/services/marketing/avis-auto-programmation";
import { defaultLevels } from "@/lib/services/marketing/avis-auto-commun";
import { publishDueReplies } from "@/lib/services/marketing/avis-auto-publication";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { runPaymentNoticesFor, setPaymentNoticesEnabled } from "@/lib/services/purchasing/supplier-payment-notices";
import { GOOGLE_ACCOUNT_PROVIDER } from "@/lib/services/account/google-account";
import { PENNYLANE_PROVIDER } from "@/lib/services/finance/pennylane-commun";
import { makeTenant, resetTestDatabase } from "./helpers";

// Chantier 07, tours 139-140 : un réglage rallumé, un compte rebranché ou un import ne fait rien partir d'ancien ni en masse.
// Données fictives, aucune requête réseau.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sansPennylane: string, maree: string;
const JOUR = 86_400_000;
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
const MIDI = new Date(`${TODAY}T11:00:00Z`);
const ilYa = (jours: number) => new Date(MIDI.getTime() - jours * JOUR);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Envois anciens", "owner", ["marketing", "finance", "achats"]);
  const co = await createCompany(A.ctx, { legalName: "Envois anciens SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bastille" })).id;
  sansPennylane = (await createEstablishment(A.ctx, { companyId: co.id, name: "Annexe" })).id;
  maree = (await createSupplier(A.ctx, { name: "Marée Durand", email: "compta@maree.test" })).id;
});
afterAll(() => pool.end());

describe("réponses automatiques aux avis Google", () => {
  const P = schema.reviewPublications,
    V = schema.reviews;
  let n = 0;
  const avis = async (at: Date) => {
    const id = `g${++n}`;
    const [r] = await db
      .insert(V)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        source: "google",
        reviewedOn: at.toISOString().slice(0, 10),
        rating: 5,
        author: "Léa",
        text: "Très bon accueil",
        fingerprint: `google:${id}`,
        externalId: id,
        externalName: `accounts/1/locations/9/reviews/${id}`,
        createdBy: A.userId,
      })
      .returning({ id: V.id });
    return { id: r!.id, rating: 5, author: "Léa", text: "Très bon accueil", createdAt: at, hasReply: false };
  };
  const prevues = () => db.select().from(P).where(eq(P.establishmentId, est));

  beforeAll(async () => {
    await db.insert(schema.integrationConnections).values({
      organizationId: A.org.id,
      provider: GOOGLE_ACCOUNT_PROVIDER,
      status: "connected",
      secretEnc: "x",
      publicConfig: { connectedAt: ilYa(200).toISOString(), connectedBy: A.userId },
    });
    await db.insert(schema.reviewAutopublish).values({
      organizationId: A.org.id,
      establishmentId: est,
      enabledBy: A.userId,
      enabledAt: ilYa(150),
      levels: { ...defaultLevels(), "5": { enabled: true, delayMinutes: 60 } },
    });
  });
  beforeEach(async () => {
    await db.delete(P);
    await db.delete(schema.notifications);
  });

  it("C07-218 : avis restés non lus des semaines, aucune réponse ne part seule ; l'avis du jour, oui", async () => {
    const vieux = [await avis(ilYa(90)), await avis(ilYa(30)), await avis(ilYa(8))];
    const recent = await avis(ilYa(1));
    const r = await db.transaction((tx) => scheduleAutoReplies(tx, A.ctx, est, [...vieux, recent], MIDI));
    expect(r).toEqual({ scheduled: 1, blocked: 0 });
    expect((await prevues()).map((p) => p.reviewId)).toEqual([recent.id]);
  });

  it("vieil avis que le client vient de changer : il a toujours sa réponse", async () => {
    const a = { ...(await avis(ilYa(90))), changedAt: ilYa(1) };
    expect(await db.transaction((tx) => scheduleAutoReplies(tx, A.ctx, est, [a], MIDI))).toMatchObject({
      scheduled: 1,
    });
  });

  it("C07-219 : réponses bloquées plus de 7 jours, retirées avec un seul message au lieu de partir ensemble", async () => {
    const poser = async (at: Date, requestedBy: string | null = null) =>
      db.insert(P).values({
        organizationId: A.org.id,
        establishmentId: est,
        reviewId: (await avis(at)).id,
        rating: 5,
        text: "Merci Léa",
        status: "scheduled",
        scheduledFor: at,
        nextAttemptAt: at,
        requestedBy,
      });
    await poser(ilYa(40));
    await poser(ilYa(20), A.userId);
    await poser(ilYa(2));
    await publishDueReplies(A.org.id, MIDI, db);
    const par = (s: string) => prevues().then((l) => l.filter((p) => p.status === s).length);
    expect(await par("cancelled")).toBe(2);
    expect(await par("scheduled")).toBe(1);
    const dits = await db.select({ t: schema.notifications.title }).from(schema.notifications);
    expect(dits).toEqual([{ t: "Réponses aux avis non envoyées à temps" }]);
    // Passe suivante : rien de plus.
    await publishDueReplies(A.org.id, MIDI, db);
    expect(await db.$count(schema.notifications)).toBe(1);
  });
});

describe("avis de paiement aux fournisseurs", () => {
  const CFG = { address: "resto@test.local", senderName: "Bastille", appUrl: "https://altair.paris" };
  const IC = schema.integrationConnections;
  const CLE = "pl_test_societe_1_0123456789";
  let payees = 1;
  const penny: Fetcher = async (url) => {
    const res = (status: number, body: unknown) => ({
      status,
      headers: { get: () => null },
      text: async () => JSON.stringify(body),
    });
    const path = new URL(url).pathname.replace(/^.*\/v2/, "");
    const liste = (items: unknown[]) => res(200, { has_more: false, next_cursor: null, items });
    if (path === "/me") return res(200, { company: { id: 1, name: "Société 1" } });
    if (path === "/supplier_invoices")
      return liste(
        Array.from({ length: payees }, (_, i) => ({
          id: 100 + i,
          invoice_number: `S-${i}`,
          supplier: { id: 5, name: "Marée Durand" },
          label: "Marée Durand",
          date: addDays(TODAY, -20),
          amount: "120.00",
          remaining_amount_with_tax: "0.00",
          payment_status: "paid",
        })),
      );
    if (path === "/suppliers") return liste([{ id: 5, name: "Marée Durand" }]);
    if (path === "/customer_invoices" || path === "/transactions") return liste([]);
    return res(403, {});
  };
  const passe = () => runPaymentNoticesFor(A.org.id, new Date(), db, CFG);
  const moi = () => and(eq(IC.provider, PENNYLANE_PROVIDER), eq(IC.establishmentId, est));
  /** La dernière lecture réussie date de `jours` jours. */
  const muette = async (jours: number) => {
    const [c] = await db.select().from(IC).where(moi());
    const at = new Date(Date.now() - jours * JOUR);
    await db
      .update(IC)
      .set({ lastSyncAt: at, publicConfig: { ...(c!.publicConfig as object), supplierReadAt: at.toISOString() } })
      .where(moi());
  };

  it("C07-220 : Pennylane muet des semaines puis de nouveau lu, les factures payées entre-temps sont rangées", async () => {
    await setPaymentNoticesEnabled(A.ctx, true);
    await savePennylaneToken(A.ctx, est, CLE, db, penny);
    expect(await passe()).toMatchObject({ emails: 0, archived: 1 });
    // Lecture régulière : la facture payée part.
    payees = 2;
    await syncPennylane(A.ctx, est, db, penny);
    expect(await passe()).toMatchObject({ emails: 1, invoices: 1 });
    // Trois semaines de silence, puis la même clé remise.
    await muette(21);
    payees = 6;
    await savePennylaneToken(A.ctx, est, CLE, db, penny);
    expect(await passe()).toEqual({ emails: 0, invoices: 0, archived: 4 });
    payees = 7;
    await syncPennylane(A.ctx, est, db, penny);
    expect(await passe()).toMatchObject({ emails: 1, invoices: 1 });
  });

  it("C07-220 : pendant la lecture qui reprend, rien ne part encore", async () => {
    await muette(21);
    await db.insert(schema.pennylaneRecords).values({
      organizationId: A.org.id,
      establishmentId: est,
      kind: "supplier_invoice",
      raw: {},
      externalId: "900",
      number: "S-900",
      thirdParty: "Marée Durand",
      date: addDays(TODAY, -5),
      amount: "50.00",
      remaining: "0",
      paymentStatus: "paid",
    });
    expect(await passe()).toEqual({ emails: 0, invoices: 0, archived: 0 });
    await muette(0);
  });

  it("C07-221 : relevé ancien importé, les paiements de plus d'un mois n'écrivent à personne", async () => {
    const facture = (number: string, paidAt: string) => ({
      organizationId: A.org.id,
      establishmentId: sansPennylane,
      supplierId: maree,
      kind: "invoice",
      invoiceNumber: number,
      invoiceDate: addDays(TODAY, -100),
      totalHt: "100.00",
      totalVat: "20.00",
      totalTtc: "120.00",
      paidAt,
      createdBy: A.userId,
    });
    await db
      .insert(schema.purchaseInvoices)
      .values([
        facture("V-1", addDays(TODAY, -90)),
        facture("V-2", addDays(TODAY, -40)),
        facture("V-3", addDays(TODAY, -3)),
      ] as never);
    const r = await passe();
    expect(r.invoices).toBe(2); // V-3, et S-900 lue plus haut
    const N = schema.supplierPaymentNotices;
    const log = await db
      .select({ n: N.invoiceNumber, s: N.status })
      .from(N)
      .where(eq(N.establishmentId, sansPennylane));
    expect(new Map(log.map((l) => [l.n, l.s]))).toEqual(
      new Map([
        ["V-1", "historique"],
        ["V-2", "historique"],
        ["V-3", "en_file"],
      ]),
    );
  });
});
