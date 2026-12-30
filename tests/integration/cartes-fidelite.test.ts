import { generateKeyPairSync } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { and, asc, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { anonymizeCustomer } from "@/lib/services/reservations/customers-effacement";
import { createCustomer, getCustomer, listCustomers, setConsent } from "@/lib/services/reservations/customers";
import { mergeCustomers } from "@/lib/services/reservations/customers-doublons";
import { knownClients } from "@/lib/services/marketing/lead-clients";
import { runAccountClosures } from "@/lib/services/account/account-closure";
import { customerLoyalty, loyaltyOverview, saveProgram } from "@/lib/services/marketing/loyalty";
import {
  canStampCards,
  cardKpis,
  createCardForCustomer,
  ensureSignupCode,
  markWallet,
  publicCard,
  publicSignup,
  redeemCard,
  refreshCard,
  signupInfo,
  stampCard,
} from "@/lib/services/marketing/loyalty-cards";
import { closeGoogleCards } from "@/lib/services/marketing/wallet-close";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TODAY = "2026-12-18";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Fidélité", "owner", ["haccp", "rh", "achats", "marketing"]);
  B = await makeTenant("Autre", "owner", ["haccp", "rh", "achats", "marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Fidèle SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Fidèle" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("cartes de fidélité (v0.571)", () => {
  it("inscription par le QR, tampons, récompense, statistiques", async () => {
    await expect(ensureSignupCode(A.ctx, est)).rejects.toThrow(/programme/);
    await saveProgram(A.ctx, {
      establishmentId: est,
      active: true,
      visitsPerReward: 2,
      rewardLabel: "Café offert",
      startsOn: "2026-12-01",
    });
    // Appuis au même instant : un seul code, sinon le QR déjà imprimé ne marcherait plus (C21-219).
    await Promise.all([1, 2, 3, 4].map(() => pool.query("select pg_sleep(0.05)")));
    const codes = await Promise.all([1, 2, 3, 4].map(() => ensureSignupCode(A.ctx, est)));
    expect(new Set(codes).size).toBe(1);
    const code = codes[0]!;
    expect(await ensureSignupCode(A.ctx, est)).toBe(code);
    expect(await signupInfo(code)).toEqual({
      establishment: "Le Fidèle",
      rewardLabel: "Café offert",
      visitsPerReward: 2,
    });
    expect(await signupInfo("INCONNU2")).toBeNull();

    await expect(publicSignup(code, { firstName: "Léa", lastName: "Test" }, { ip: null })).rejects.toThrow(
      /e-mail ou votre téléphone/,
    );
    // Case « nouvelles par e-mail » cochée sans adresse : dit au client, l'accord n'est pas perdu en silence (C04-183).
    await expect(
      publicSignup(code, { firstName: "L", lastName: "T", phone: "0612345678", consentEmail: true }, { ip: null }),
    ).rejects.toThrow(/décochez la case/);
    // Audit 360° (C04-025) : un numéro inexploitable est refusé, jamais ignoré en silence.
    await expect(
      publicSignup(code, { firstName: "L", lastName: "T", email: "l.t@example.com", phone: "12" }, { ip: null }),
    ).rejects.toThrow(/Numéro de téléphone incomplet/);
    await expect(
      publicSignup(code, { firstName: "R", lastName: "Bot", email: "bot@example.com", website: "x" }, { ip: null }),
    ).rejects.toThrow(/refusée/);
    await expect(
      publicSignup(code, { firstName: "piege-site.com", lastName: "T", email: "l.t@example.com" }, { ip: null }),
    ).rejects.toThrow(/adresse de site/);
    const card = (
      await publicSignup(
        code,
        { firstName: "Léa", lastName: "Test", email: "Lea.Carte@example.com", consentEmail: true },
        { ip: "203.0.113.9" },
      )
    ).card!;
    expect(card).toMatch(/^[A-HJ-NP-Z2-9]{10}$/);
    // Fiche existante (même e-mail ou même téléphone) : la carte n'est jamais rendue à qui tape ces données (audit 18/12),
    // son lien part à l'e-mail de la fiche. Pas de doublon de client.
    expect(
      await publicSignup(code, { firstName: "Intrus", lastName: "X", email: "lea.carte@example.com" }, { ip: null }),
    ).toEqual({ card: null });
    const customers = await db
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.organizationId, A.ctx.organizationId));
    expect(customers).toHaveLength(1);
    expect(customers[0]).toMatchObject({ consentEmail: true, email: "lea.carte@example.com" });

    expect(await publicCard(card, TODAY)).toMatchObject({ establishment: "Le Fidèle", progress: 0, available: 0 });
    const t0 = new Date("2026-12-18T12:00:00Z");
    expect(await stampCard(A.ctx, card, TODAY, t0)).toMatchObject({ progress: 1, available: 0 });
    await expect(stampCard(A.ctx, card, TODAY, new Date(t0.getTime() + 30 * 60_000))).rejects.toThrow(/2 heures/);
    expect(await stampCard(A.ctx, card, TODAY, new Date(t0.getTime() + 3 * 3_600_000))).toMatchObject({
      progress: 0,
      available: 1,
    });
    // Un autre restaurant ne peut pas tamponner cette carte.
    await expect(stampCard(B.ctx, card, TODAY)).rejects.toThrow(/inconnue/);
    expect(await redeemCard(A.ctx, card, TODAY)).toMatchObject({ available: 0, progress: 0 });
    await expect(redeemCard(A.ctx, card, TODAY)).rejects.toThrow(/Pas encore/);

    const p = (
      await db.select().from(schema.loyaltyPrograms).where(eq(schema.loyaltyPrograms.establishmentId, est))
    )[0]!;
    expect(await cardKpis(A.ctx, p, TODAY)).toMatchObject({
      cards: 1,
      newThisMonth: 1,
      active90: 1,
      stampsThisMonth: 2,
      rewardsThisMonth: 1,
      returning: 1,
      inWallet: 0,
    });
    // Carte créée le 1er décembre à 0 h 30 (heure de Paris) : elle compte dans le mois de décembre (tour 6 Marketing).
    await db
      .update(schema.loyaltyCards)
      .set({ createdAt: new Date("2026-11-30T23:30:00Z") })
      .where(eq(schema.loyaltyCards.establishmentId, est));
    expect((await cardKpis(A.ctx, p, TODAY)).newThisMonth).toBe(1);
    // Une deuxième carte sans aucun passage n'est ni active ni revenue (audit 360°, C04-034 : elle comptait les
    // passages des autres clients).
    const [vide] = await db
      .insert(schema.customers)
      .values({ organizationId: A.ctx.organizationId, lastName: "Jamais venue" })
      .returning();
    await createCardForCustomer(A.ctx, { customerId: vide!.id, establishmentId: est });
    expect(await cardKpis(A.ctx, p, TODAY)).toMatchObject({ cards: 2, active90: 1, returning: 1 });
    // Carte prise au comptoir, pas encore de tampon : le client est dans la liste des membres (C04-265).
    const o = await loyaltyOverview(A.ctx, est, TODAY);
    expect(o.members.map((m) => m.lastName).sort()).toEqual(["Jamais venue", "Test"]);
    expect(o.members.find((m) => m.lastName === "Jamais venue")).toMatchObject({ visits: 0, state: { progress: 0 } });
    expect(o.totals).toMatchObject({ members: 2, rewardsAvailable: 0 });
    await db.delete(schema.loyaltyCards).where(eq(schema.loyaltyCards.customerId, vide!.id));
  });

  it("e-mail d'un client et téléphone d'un autre : la fiche de l'e-mail est choisie, puis celle qui a déjà sa carte", async () => {
    // Signalé par le chantier Base de données (audit 360°, C04-032) : sans tri, la fiche dépendait de l'ordre de la base.
    const org = A.ctx.organizationId;
    const at = (d: number) => new Date(`2026-11-0${d}T10:00:00Z`);
    const add = async (v: { lastName: string; email?: string; phone?: string; createdAt: Date }) =>
      (
        await db
          .insert(schema.customers)
          .values({ organizationId: org, ...v })
          .returning()
      )[0]!;
    await add({ lastName: "Telephone", phone: "+33655550101", email: "autre@example.com", createdAt: at(1) });
    const ancien = await add({ lastName: "Mail", email: "double@example.com", createdAt: at(2) });
    const avecCarte = await add({ lastName: "Mail", email: "Double@example.com", createdAt: at(3) });
    const code = await ensureSignupCode(A.ctx, est);
    const signup = () =>
      publicSignup(
        code,
        { firstName: "D", lastName: "Mail", email: "double@example.com", phone: "0655550101" },
        { ip: null },
      );
    const cartes = async () =>
      (await db.select().from(schema.loyaltyCards).where(eq(schema.loyaltyCards.organizationId, org))).map(
        (c) => c.customerId,
      );
    await createCardForCustomer(A.ctx, { customerId: avecCarte.id, establishmentId: est });
    const avant = await cartes();
    expect(await signup()).toEqual({ card: null });
    expect(await cartes()).toEqual(avant); // ni la fiche du téléphone, ni une deuxième carte pour le même e-mail
    await db.delete(schema.loyaltyCards).where(eq(schema.loyaltyCards.customerId, avecCarte.id));
    await signup();
    expect(await cartes()).toContain(ancien.id); // sans carte : la fiche la plus ancienne
  });

  it("carte créée depuis la fiche client, visible sur la fiche ; visite déjà comptée par la réservation", async () => {
    const c = await createCustomer(A.ctx, { lastName: "Martin", firstName: "Paul", phone: "0612345678" });
    const card = await createCardForCustomer(A.ctx, { customerId: c.id, establishmentId: est });
    expect(await createCardForCustomer(A.ctx, { customerId: c.id, establishmentId: est })).toBe(card);
    expect((await customerLoyalty(A.ctx, c.id, TODAY))[0]!.card).toBe(card);
    await db.insert(schema.reservations).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      customerId: c.id,
      day: TODAY,
      time: "12:30",
      startsAt: new Date(`${TODAY}T11:30:00Z`),
      endsAt: new Date(`${TODAY}T13:00:00Z`),
      covers: 2,
      status: "arrivee",
      name: "Martin",
      createdBy: A.ctx.userId,
    });
    await expect(stampCard(A.ctx, card, TODAY)).rejects.toThrow(/réservation/);
    expect(await publicCard(card, TODAY)).toMatchObject({ progress: 1, firstName: "Paul" });
    // Faille signalée par l'audit : quelqu'un tape le téléphone de Paul sur le QR d'inscription. Il ne reçoit pas sa carte.
    const code = await ensureSignupCode(A.ctx, est);
    expect(
      await publicSignup(code, { firstName: "Faux", lastName: "Paul", phone: "06 12 34 56 78" }, { ip: null }),
    ).toEqual({
      card: null,
    });
  });

  it("v0.654.2 : l'accès Marketing (modifier) tamponne sans ouvrir les fiches clients ; la lecture seule ne tamponne pas", async () => {
    const c = await createCustomer(A.ctx, { lastName: "Durand", firstName: "Zoé", phone: "0698765432" });
    const card = await createCardForCustomer(A.ctx, { customerId: c.id, establishmentId: est });
    const marketing = {
      ...A.ctx,
      role: "module" as const,
      permissions: new Set(["marketing.view", "marketing.manage"] as const),
    } as unknown as typeof A.ctx;
    const reader = { ...marketing, permissions: new Set(["marketing.view"] as const) } as unknown as typeof A.ctx;
    expect(canStampCards(marketing)).toBe(true);
    expect(canStampCards(reader)).toBe(false);
    expect(await stampCard(marketing, card, TODAY)).toMatchObject({ progress: 1 });
    await expect(stampCard(reader, card, TODAY)).rejects.toThrow();
    await expect(createCustomer(marketing, { lastName: "Interdit", phone: "0611111111" })).rejects.toThrow();
  });
  it("22/12 : un accès limité à l'établissement tamponne la carte d'un client sans réservation (« Client introuvable »)", async () => {
    const c = await createCustomer(A.ctx, { lastName: "Sansresa", firstName: "Jo", phone: "0622334455" });
    const card = await createCardForCustomer(A.ctx, { customerId: c.id, establishmentId: est });
    const limited = { ...A.ctx, establishmentIds: [est] } as typeof A.ctx;
    expect(await stampCard(limited, card, TODAY)).toMatchObject({ progress: 1 });
    // Sa fiche et la liste des clients aussi : un responsable y arrivait sur une page introuvable (C04-332).
    expect((await getCustomer(limited, c.id, TODAY)).customer.id).toBe(c.id);
    expect((await listCustomers(limited, { q: "Sansresa", today: TODAY })).rows).toMatchObject([
      { id: c.id, bookings: 0, visits: 1 },
    ]);
    const lead = { id: "l", phone: "06 22 33 44 55", email: null };
    expect((await knownClients(limited, [lead])).get("l")?.file).toMatchObject({ id: c.id, visits: 1 });
    // Client sans rien dans ce restaurant : toujours hors de portée.
    const loin = await createCustomer(A.ctx, { lastName: "Lointain", phone: "0622334466" });
    await expect(getCustomer(limited, loin.id, TODAY)).rejects.toThrow(/introuvable/);
    expect((await listCustomers(limited, { q: "Lointain", today: TODAY })).total).toBe(0);
    // Limité à un autre établissement : refusé.
    const ailleurs = { ...A.ctx, establishmentIds: [] } as typeof A.ctx;
    await expect(stampCard(ailleurs, card, TODAY, new Date(Date.now() + 5 * 3_600_000))).rejects.toThrow();
  });

  it("effacement RGPD : carte supprimée, adresse retirée des listes de campagne, e-mail en file annulé (audit 23/12)", async () => {
    const c = await createCustomer(A.ctx, { lastName: "Efface", firstName: "Lou", email: "Lou.Efface@exemple.fr" });
    const card = await createCardForCustomer(A.ctx, { customerId: c.id, establishmentId: est });
    const [camp] = await db
      .insert(schema.marketingCampaigns)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        title: "Essai",
        segment: "tous",
        subject: "Essai",
        body: "Bonjour",
      })
      .returning({ id: schema.marketingCampaigns.id });
    await db.insert(schema.campaignRecipients).values({
      organizationId: A.ctx.organizationId,
      campaignId: camp!.id,
      customerId: c.id,
      email: "lou.efface@exemple.fr",
      unsubscribeTokenHash: `efface-${c.id}`,
    });
    await db.insert(schema.emailOutbox).values({
      organizationId: A.ctx.organizationId,
      kind: "campagne",
      toEmail: "lou.efface@exemple.fr",
      subject: "Essai",
      text: "Bonjour",
    });
    await anonymizeCustomer(A.ctx, c.id);
    expect(await publicCard(card, TODAY)).toBeNull();
    const cr = await db.select().from(schema.campaignRecipients).where(eq(schema.campaignRecipients.customerId, c.id));
    expect(cr.map((r) => r.email)).toEqual([""]);
    const ob = await db
      .select()
      .from(schema.emailOutbox)
      .where(eq(schema.emailOutbox.toEmail, "lou.efface@exemple.fr"));
    expect(ob).toEqual([]);
  });

  it("fusion de deux fiches : la carte du client continue de s'ouvrir, ses tampons s'additionnent (C12-023)", async () => {
    const fiche = async (lastName: string) => (await createCustomer(A.ctx, { firstName: "Nina", lastName })).id;
    // Fiche née d'une réservation (gardée) et fiche née du QR de fidélité (retirée).
    const garde = await fiche("Fictive");
    const retire = await fiche("Fictive bis");
    const carte = await createCardForCustomer(A.ctx, { customerId: retire, establishmentId: est });
    await stampCard(A.ctx, carte, TODAY);
    await db.insert(schema.privacyRequests).values({
      organizationId: A.org.id,
      subjectKind: "client",
      customerId: retire,
      subjectLabel: "Nina Fictive",
      requestType: "acces",
      channel: "email",
      receivedOn: TODAY,
    });
    await mergeCustomers(A.ctx, garde, retire);
    expect(await publicCard(carte, TODAY)).toMatchObject({ customerId: garde, progress: 1 });
    const [demande] = await db
      .select()
      .from(schema.privacyRequests)
      .where(eq(schema.privacyRequests.subjectLabel, "Nina Fictive"));
    expect(demande!.customerId).toBe(garde);

    // Une carte de chaque côté : celle qui sert reste, l'autre disparaît (une seule carte par client et par restaurant).
    const double = await fiche("Fictive ter");
    const jamais = await createCardForCustomer(A.ctx, { customerId: double, establishmentId: est });
    await mergeCustomers(A.ctx, double, garde);
    expect(await publicCard(carte, TODAY)).toMatchObject({ customerId: double });
    expect(await publicCard(jamais, TODAY)).toBeNull();
  });

  it("désabonnement au même instant qu'une fusion : il est respecté (C12-023)", async () => {
    const a = (await createCustomer(A.ctx, { firstName: "Ugo", lastName: "Fictif", email: "ugo@example.com" })).id;
    const b = (await createCustomer(A.ctx, { firstName: "Ugo", lastName: "Fictif bis" })).id;
    await setConsent(A.ctx, a, { email: true, sms: false, source: "oral" });
    let fusion: Promise<unknown> | null = null;
    await db.transaction(async (tx) => {
      await setConsent(A.ctx, a, { email: false, sms: false, source: "oral" }, undefined, tx);
      fusion = mergeCustomers(A.ctx, a, b);
      await new Promise((r) => setTimeout(r, 300));
    });
    await fusion;
    const [c] = await db.select().from(schema.customers).where(eq(schema.customers.id, a));
    expect(c!.consentEmail).toBe(false);
  });
  it("accord retiré sur une fiche en cours de fusion : refus clair, jamais un faux succès (C12-039)", async () => {
    const garde = (await createCustomer(A.ctx, { firstName: "Zoé", lastName: "Fictif" })).id;
    const partie = (await createCustomer(A.ctx, { firstName: "Zoé", lastName: "Fictif bis", email: "zoe@example.com" }))
      .id;
    await setConsent(A.ctx, partie, { email: true, sms: false, source: "oral" });
    let retrait: Promise<string> | null = null;
    await db.transaction(async (tx) => {
      await mergeCustomers(A.ctx, garde, partie, tx);
      retrait = setConsent(A.ctx, partie, { email: false, sms: false, source: "oral" }).then(
        () => "enregistré",
        (e: Error) => e.message,
      );
      await new Promise((r) => setTimeout(r, 300));
    });
    expect(await retrait).toContain("vient d'être fusionnée");
  });
});

describe("carte rangée dans Google Wallet puis supprimée dans ALTAIR (C21-127)", () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  let patches: { url: string; body: Record<string, unknown> }[] = [];
  /** Faux Google : aucun appel réel. */
  const fakeGoogle = (status: number) => {
    patches = [];
    vi.stubEnv("GOOGLE_WALLET_ISSUER_ID", "3388000000012345678");
    vi.stubEnv(
      "GOOGLE_WALLET_SERVICE_ACCOUNT",
      Buffer.from(
        JSON.stringify({
          client_email: "wallet@projet.iam.gserviceaccount.com",
          private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
        }),
      ).toString("base64"),
    );
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (String(url).includes("oauth2")) return Response.json({ access_token: "jeton-test" });
      patches.push({ url: String(url), body: JSON.parse(String(init.body)) });
      return new Response("{}", { status });
    });
  };
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  let own: string;
  beforeAll(async () => {
    const co = await createCompany(A.ctx, { legalName: "Wallet SAS" });
    own = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Wallet" })).id;
    await saveProgram(A.ctx, {
      establishmentId: own,
      active: true,
      visitsPerReward: 5,
      rewardLabel: "Café offert",
      startsOn: "2026-12-01",
    });
  });
  const inWallet = async (firstName: string, google = true) => {
    const c = await createCustomer(A.ctx, { firstName, lastName: "Fictif" });
    const code = await createCardForCustomer(A.ctx, { customerId: c.id, establishmentId: own });
    if (google) await markWallet(code, "google");
    const [card] = await db.select().from(schema.loyaltyCards).where(eq(schema.loyaltyCards.code, code));
    return { id: c.id, code, card: card!.id };
  };
  const lastClose = async () =>
    (
      await db
        .select()
        .from(schema.auditLog)
        .where(
          and(
            eq(schema.auditLog.action, "loyalty.wallet_close"),
            eq(schema.auditLog.organizationId, A.ctx.organizationId),
          ),
        )
        // Sans tri, PostgreSQL rend les lignes dans l'ordre qu'il veut : la dernière n'était pas toujours la plus récente.
        .orderBy(asc(schema.auditLog.createdAt))
    ).at(-1)?.after;

  it("client effacé : la copie de Google est désactivée et vidée du prénom et du numéro", async () => {
    fakeGoogle(200);
    const c = await inWallet("Prénomsecret");
    expect(await anonymizeCustomer(A.ctx, c.id)).toMatchObject({ walletFailed: 0 });
    expect(patches).toHaveLength(1);
    expect(patches[0]!.url).toContain(c.card.replace(/-/g, ""));
    expect(patches[0]!.body).toMatchObject({ state: "INACTIVE", accountName: "Carte supprimée" });
    expect(JSON.stringify(patches[0]!.body)).not.toMatch(new RegExp(`Prénomsecret|${c.code}`));
    expect(await lastClose()).toEqual({ closed: 1, failed: [] });
  });

  it("carte jamais ajoutée à Google : aucun appel", async () => {
    fakeGoogle(200);
    const c = await inWallet("Sans", false);
    await anonymizeCustomer(A.ctx, c.id);
    expect(patches).toHaveLength(0);
  });

  it("Google refuse trois fois : la fiche est effacée, l'échec est dit et tracé", async () => {
    fakeGoogle(500);
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const c = await inWallet("Refus");
    expect(await anonymizeCustomer(A.ctx, c.id)).toMatchObject({ walletFailed: 1 });
    quiet.mockRestore();
    expect(patches).toHaveLength(3);
    expect(await publicCard(c.code, TODAY)).toBeNull();
    expect(await lastClose()).toEqual({ closed: 0, failed: [c.card] });
  });

  it("fusion : seule la carte retirée est désactivée", async () => {
    fakeGoogle(200);
    const old = await inWallet("Double");
    const kept = await inWallet("Double");
    await db
      .update(schema.loyaltyCards)
      .set({ googleWalletAt: new Date("2026-12-01T10:00:00Z") })
      .where(eq(schema.loyaltyCards.id, old.card));
    const { googleCards } = await mergeCustomers(A.ctx, old.id, kept.id);
    // Rien n'est demandé à Google pendant la fusion : la désactivation suit la réponse (C10-187).
    expect(patches).toHaveLength(0);
    expect(googleCards).toEqual([old.card]);
    await closeGoogleCards({ organizationId: A.ctx.organizationId, userId: A.ctx.userId }, googleCards);
    expect(patches.map((p) => p.url.endsWith(old.card.replace(/-/g, "")))).toEqual([true]);
    expect(await publicCard(kept.code, TODAY)).not.toBeNull();
  });

  it("tampon : enregistré sans attendre Google, puis la copie du téléphone suit (C10-187)", async () => {
    fakeGoogle(200);
    const c = await inWallet("Tampon");
    expect((await stampCard(A.ctx, c.code, TODAY)).progress).toBe(1);
    expect(patches).toHaveLength(0);
    await refreshCard(B.ctx.organizationId, c.code, TODAY);
    expect(patches).toHaveLength(0);
    await refreshCard(A.ctx.organizationId, c.code, TODAY);
    expect(patches.map((p) => p.url.endsWith(c.card.replace(/-/g, "")))).toEqual([true]);
  });

  it("compte fermé : toutes ses cartes Google sont désactivées", async () => {
    fakeGoogle(200);
    const C = await makeTenant("Fermé", "owner", ["haccp", "rh", "achats", "marketing"]);
    const co = await createCompany(C.ctx, { legalName: "Fermé SAS" });
    const e = (await createEstablishment(C.ctx, { companyId: co.id, name: "Le Fermé" })).id;
    await saveProgram(C.ctx, {
      establishmentId: e,
      active: true,
      visitsPerReward: 5,
      rewardLabel: "Café offert",
      startsOn: "2026-12-01",
    });
    for (const firstName of ["Un", "Deux"]) {
      const c = await createCustomer(C.ctx, { firstName, lastName: "Fictif" });
      await markWallet(await createCardForCustomer(C.ctx, { customerId: c.id, establishmentId: e }), "google");
    }
    await db
      .update(schema.organizations)
      .set({ closureRequestedAt: new Date("2026-10-01T00:00:00Z") })
      .where(eq(schema.organizations.id, C.ctx.organizationId));
    expect(await runAccountClosures(new Date("2026-12-18T10:00:00Z"))).toEqual({ closed: 1, failed: 0 });
    expect(patches).toHaveLength(2);
    expect(patches.every((p) => p.body.state === "INACTIVE")).toBe(true);
  });
});
