/** Fidélité au comptoir, audit 360° tour 12 (C04-067, C04-068, C04-070) : une visite, une récompense, un e-mail. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { addDays } from "@/lib/reservations/rules";
import { todayParis } from "@/lib/web/scope";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createCustomer, getCustomer, listCustomers, setConsent } from "@/lib/services/reservations/customers";
import { adjustLoyalty, redeemReward, saveProgram } from "@/lib/services/marketing/loyalty";
import {
  CARD_LINK_MAIL_KIND,
  cardKpis,
  createCardForCustomer,
  ensureSignupCode,
  publicCard,
  publicSignup,
  stampCard,
} from "@/lib/services/marketing/loyalty-cards";
import { customerAnalysis } from "@/lib/services/reservations/customer-analytics";
import { segmentCounts } from "@/lib/services/marketing/marketing";
import { saveMailSettings } from "@/lib/services/core/mail";
import { makeTenant, resetTestDatabase } from "./helpers";

const TODAY = todayParis();
const H = 3_600_000;
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, customerId: string, card: string;
let program: Awaited<ReturnType<typeof saveProgram>>;
let n = 0;

const visit = async (startsAt: Date, day = TODAY) => {
  await db.insert(schema.reservations).values({
    organizationId: A.org.id,
    establishmentId: est,
    customerId,
    day,
    time: "12:30",
    startsAt,
    endsAt: new Date(startsAt.getTime() + 1.5 * H),
    covers: 2,
    status: "arrivee",
    name: "Fictif",
    createdBy: A.userId,
  });
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Comptoir", "owner", ["haccp", "rh", "achats", "marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Comptoir SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Comptoir" })).id;
  await saveMailSettings(
    A.ctx,
    { address: "resto@gmail.com", senderName: "Le Comptoir", appPassword: "abcdabcdabcdabcd" },
    "https://altair.test",
  );
  program = await saveProgram(A.ctx, {
    establishmentId: est,
    active: true,
    visitsPerReward: 5,
    rewardLabel: "Café offert",
    startsOn: addDays(TODAY, -30),
  });
});
beforeEach(async () => {
  await db.delete(schema.customers).where(eq(schema.customers.organizationId, A.org.id));
  customerId = (await createCustomer(A.ctx, { lastName: `Fictif${++n}`, email: `client${n}@example.test` })).id;
  card = await createCardForCustomer(A.ctx, { customerId, establishmentId: est });
});
afterAll(async () => {
  await pool.end();
});

describe("Fidélité au comptoir", () => {
  it("carte tamponnée puis réservation notée « arrivée » : une seule visite", async () => {
    const now = new Date();
    await stampCard(A.ctx, card, TODAY, now);
    await visit(now);
    expect(await publicCard(card, TODAY)).toMatchObject({ progress: 1 });
    expect(await cardKpis(A.ctx, program, TODAY)).toMatchObject({ cards: 1, returning: 0 });
    // Un autre passage, loin du tampon, compte bien.
    await visit(new Date(now.getTime() - 26 * H), addDays(TODAY, -1));
    expect(await publicCard(card, TODAY)).toMatchObject({ progress: 2 });
    expect(await cardKpis(A.ctx, program, TODAY)).toMatchObject({ returning: 1 });
  });

  it("dîner de la veille tamponné après minuit : déjà compté par la réservation", async () => {
    const now = new Date();
    await visit(new Date(now.getTime() - 2 * H), addDays(TODAY, -1));
    await expect(stampCard(A.ctx, card, TODAY, now)).rejects.toThrow(/déjà comptée/);
  });

  it("récompense touchée deux fois : la deuxième n'est pas retirée au client", async () => {
    await adjustLoyalty(A.ctx, { establishmentId: est, customerId, visits: 10, reason: "Reprise" }, TODAY);
    const remise = () => redeemReward(A.ctx, { establishmentId: est, customerId }, TODAY);
    await remise();
    await expect(remise()).rejects.toThrow(/moins d'une minute/);
    expect(await publicCard(card, TODAY)).toMatchObject({ available: 1 });
    await db
      .update(schema.loyaltyEvents)
      .set({ createdAt: sql`now() - interval '2 minutes'` })
      .where(and(eq(schema.loyaltyEvents.customerId, customerId), eq(schema.loyaltyEvents.kind, "recompense")));
    await remise();
    expect(await publicCard(card, TODAY)).toMatchObject({ available: 0 });
  });

  it("lien de la carte demandé trois fois : un seul e-mail par quart d'heure", async () => {
    const code = await ensureSignupCode(A.ctx, est);
    const demande = () =>
      publicSignup(code, { firstName: "Léa", lastName: "Fictive", email: `client${n}@example.test` }, { ip: null });
    const mails = () => db.$count(schema.emailOutbox, eq(schema.emailOutbox.kind, CARD_LINK_MAIL_KIND));
    const before = await mails();
    for (let i = 0; i < 3; i++) expect(await demande()).toEqual({ card: null });
    expect((await mails()) - before).toBe(1);
    await db.update(schema.emailOutbox).set({ createdAt: sql`now() - interval '20 minutes'` });
    await demande();
    expect((await mails()) - before).toBe(2);
  });

  it("client revenu sans réserver, carte tamponnée : plus « à faire revenir », et sa dernière visite est la bonne", async () => {
    await setConsent(A.ctx, customerId, { email: true, sms: false, source: "oral" });
    const old = (d: number) => visit(new Date(Date.now() - d * 24 * H), addDays(TODAY, -d));
    for (const d of [100, 120, 140]) await old(d);
    expect(await segmentCounts(A.ctx, est, TODAY)).toMatchObject({ accord: 1, inactifs: 1, habitues: 1 });
    expect((await customerAnalysis(A.ctx, est, TODAY)).atRisk).toHaveLength(1);
    await stampCard(A.ctx, card, TODAY);
    expect(await segmentCounts(A.ctx, est, TODAY)).toMatchObject({ accord: 1, inactifs: 0, habitues: 1 });
    expect((await customerAnalysis(A.ctx, est, TODAY)).atRisk).toHaveLength(0);
    expect((await listCustomers(A.ctx, { today: TODAY })).rows[0]).toMatchObject({ visits: 4, lastVisit: TODAY });
    expect((await getCustomer(A.ctx, customerId, TODAY)).stats).toMatchObject({
      visits: 4,
      firstVisit: addDays(TODAY, -140),
      lastVisit: TODAY,
    });
  });

  it("client connu par sa seule carte : dans les newsletters de son restaurant, pas dans celles des autres", async () => {
    await setConsent(A.ctx, customerId, { email: true, sms: false, source: "oral" });
    const [co] = await db.select().from(schema.companies).where(eq(schema.companies.organizationId, A.org.id));
    const autre = (await createEstablishment(A.ctx, { companyId: co!.id, name: "L'Autre" })).id;
    await stampCard(A.ctx, card, TODAY);
    expect(await segmentCounts(A.ctx, est, TODAY)).toMatchObject({ accord: 1, nouveaux: 1 });
    expect(await segmentCounts(A.ctx, autre, TODAY)).toMatchObject({ accord: 0 });
    // Un gérant limité à ce restaurant le compte aussi.
    expect(await segmentCounts({ ...A.ctx, establishmentIds: [est] }, est, TODAY)).toMatchObject({ accord: 1 });
  });
});
