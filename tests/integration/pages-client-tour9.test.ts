/** Pages vues par un client, audit 360° tour 9 (C04-054 à C04-058) : inscription renvoyée, accord coché, lien de désabonnement ancien. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { addDays } from "@/lib/reservations/rules";
import { hashToken } from "@/lib/services/core/auth";
import { todayParis } from "@/lib/web/scope";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createCustomer } from "@/lib/services/reservations/customers";
import { createDefaultServices } from "@/lib/services/reservations/reservations-services";
import { publicBook, saveOnlineSettings } from "@/lib/services/reservations/online-booking";
import { publicCancelReservation, publicReservationView } from "@/lib/services/reservations/reservation-self-service";
import { saveProgram } from "@/lib/services/marketing/loyalty";
import { ensureSignupCode, publicCard, publicSignup, stampCard } from "@/lib/services/marketing/loyalty-cards";
import { unsubscribe, unsubscribeInfo } from "@/lib/services/marketing/marketing";
import { makeTenant, resetTestDatabase } from "./helpers";

const META = { ip: null, userAgent: "vitest" };
const TODAY = todayParis();
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, code: string;
const program = (active: boolean) =>
  saveProgram(A.ctx, {
    establishmentId: est,
    active,
    visitsPerReward: 5,
    rewardLabel: "Café offert",
    startsOn: addDays(TODAY, -30),
  });
const byEmail = (email: string) => db.select().from(schema.customers).where(eq(schema.customers.email, email));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour neuf", "owner", ["haccp", "rh", "achats", "marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Neuf SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Neuf" })).id;
  await db.update(schema.establishments).set({ contactPhone: "+33100000000" }).where(eq(schema.establishments.id, est));
  await program(true);
  code = await ensureSignupCode(A.ctx, est);
});
afterAll(async () => {
  await pool.end();
});

describe("Pages du client, tour 9", () => {
  it("inscription envoyée deux fois : une seule fiche, et la carte est rendue au même client", async () => {
    const lea = { firstName: "Léa", lastName: "Fictive", phone: "06 11 22 33 44" };
    const [a, b] = await Promise.all([publicSignup(code, lea, { ip: null }), publicSignup(code, lea, { ip: null })]);
    expect(a.card).toBeTruthy();
    expect(b.card).toBe(a.card);
    expect(await db.select().from(schema.customers)).toHaveLength(1);
    // Un autre nom sur le même numéro ne voit jamais la carte.
    expect((await publicSignup(code, { ...lea, firstName: "Intrus" }, { ip: null })).card).toBeNull();
    // Une fois tamponnée, la carte n'est plus rendue par le formulaire.
    await stampCard(A.ctx, a.card!, TODAY);
    expect((await publicSignup(code, lea, { ip: null })).card).toBeNull();
  });

  it("client déjà connu qui coche « recevoir les nouvelles » : l'accord est gardé, seulement pour sa propre adresse", async () => {
    await createCustomer(A.ctx, {
      firstName: "Paul",
      lastName: "Fictif",
      email: "paul@example.com",
      phone: "0622334455",
    });
    await publicSignup(
      code,
      { firstName: "X", lastName: "Y", email: "autre@example.com", phone: "0622334455", consentEmail: true },
      { ip: null },
    );
    expect((await byEmail("paul@example.com"))[0]!.consentEmail).toBe(false);
    const r = await publicSignup(
      code,
      { firstName: "Paul", lastName: "Fictif", email: "Paul@example.com", consentEmail: true },
      { ip: null },
    );
    expect(r.card).toBeNull();
    expect((await byEmail("paul@example.com"))[0]).toMatchObject({ consentEmail: true, consentEmailSource: "site" });
  });

  it("programme en pause : la carte le dit, les tampons restent", async () => {
    const card = (
      await publicSignup(code, { firstName: "Zoé", lastName: "Fictive", phone: "0633445566" }, { ip: null })
    ).card!;
    await stampCard(A.ctx, card, TODAY);
    await program(false);
    expect(await publicCard(card, TODAY)).toMatchObject({ active: false, progress: 1 });
    await program(true);
    expect(await publicCard(card, TODAY)).toMatchObject({ active: true, progress: 1 });
  });

  it("ancien lien de désabonnement après un nouvel accord : il propose encore de se désabonner", async () => {
    const [paul] = await byEmail("paul@example.com");
    const [camp] = await db
      .insert(schema.marketingCampaigns)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        title: "Essai",
        segment: "tous",
        subject: "Essai",
        body: "Essai",
      })
      .returning();
    await db.insert(schema.campaignRecipients).values({
      organizationId: A.ctx.organizationId,
      campaignId: camp!.id,
      customerId: paul!.id,
      email: "paul@example.com",
      unsubscribeTokenHash: hashToken("jeton-fictif"),
    });
    expect(await unsubscribeInfo("jeton-fictif")).toMatchObject({ done: false });
    expect(await unsubscribe("jeton-fictif")).toBe(true);
    expect(await unsubscribeInfo("jeton-fictif")).toMatchObject({ done: true });
    await db.update(schema.customers).set({ consentEmail: true }).where(eq(schema.customers.id, paul!.id));
    expect(await unsubscribeInfo("jeton-fictif")).toMatchObject({ done: false });
    expect(await unsubscribe("jeton-fictif")).toBe(true);
    expect((await byEmail("paul@example.com"))[0]!.consentEmail).toBe(false);
  });

  it("page de réservation : téléphone du restaurant, e-mail connu ou non, lien pour réserver à nouveau", async () => {
    await createDefaultServices(A.ctx, est, { serviceCapacity: 20 });
    const token = (await saveOnlineSettings(A.ctx, {
      establishmentId: est,
      enabled: true,
      maxCovers: 8,
      autoConfirm: false,
      leadMinutes: 0,
      days: 60,
    }))!.onlineToken!;
    const r = await publicBook(
      token,
      { day: addDays(TODAY, 5), time: "20:00", covers: 2, name: "Fictif", phone: "0644556677" },
      META,
    );
    expect(await publicReservationView(r.manageToken)).toMatchObject({
      phone: "+33100000000",
      bookingUrl: `/reserver/${token}`,
    });
    await publicCancelReservation(r.manageToken, META);
    expect((await publicReservationView(r.manageToken))!.state).toMatchObject({ reason: "deja_annulee" });
  });
});
