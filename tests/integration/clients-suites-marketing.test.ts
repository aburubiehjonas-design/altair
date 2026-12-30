/** Clients d'un autre restaurant, effacement, habitués et résultats d'une newsletter (C04-335 à C04-339). */
import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createLead, setLeadStage } from "@/lib/services/marketing/commercial";
import { leadsToErase } from "@/lib/services/marketing/lead-clients";
import { saveProgram } from "@/lib/services/marketing/loyalty";
import { createCardForCustomer } from "@/lib/services/marketing/loyalty-cards";
import { getCampaign, listCampaigns } from "@/lib/services/marketing/marketing";
import { customerAnalysis } from "@/lib/services/reservations/customer-analytics";
import { createCustomer, getCustomer, updateCustomer } from "@/lib/services/reservations/customers";
import { STAMP_LABEL } from "@/lib/services/reservations/visits";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, other: string, only: AccessContext;
const TODAY = "2026-11-28";

const client = async (lastName: string, o: Record<string, unknown> = {}) =>
  (await createCustomer(A.ctx, { lastName, ...o })).id;
async function booking(customerId: string, day: string, status: string, establishmentId = est, createdAt?: Date) {
  const at = new Date(`${day}T19:00:00Z`);
  await db.insert(schema.reservations).values({
    organizationId: A.ctx.organizationId,
    establishmentId,
    customerId,
    day,
    time: "20:00",
    startsAt: at,
    endsAt: new Date(at.getTime() + 7_200_000),
    covers: 2,
    status,
    name: "Client test",
    createdBy: A.ctx.userId,
    ...(createdAt ? { createdAt } : {}),
  });
}
const stamp = (customerId: string, at: string, establishmentId = est) =>
  db.insert(schema.loyaltyEvents).values({
    organizationId: A.ctx.organizationId,
    establishmentId,
    customerId,
    kind: "ajustement",
    label: STAMP_LABEL,
    visits: 1,
    createdAt: new Date(at),
  });
const lead = (o: Record<string, unknown>) =>
  createLead(A.ctx, {
    establishmentId: est,
    title: "Anniversaire",
    eventKind: "groupe",
    eventDate: "2026-12-12",
    guests: 25,
    contactName: "Contact",
    ...o,
  } as never);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Suites");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Suites SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  other = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Café" })).id;
  only = { ...A.ctx, establishmentIds: [est] };
  await saveProgram(A.ctx, {
    establishmentId: est,
    active: true,
    visitsPerReward: 10,
    rewardLabel: "Un café",
    startsOn: "2026-01-01",
  });
});
afterAll(async () => {
  await pool.end();
});

it("numéro d'un client d'un autre restaurant : refusé sans donner son nom (C04-335)", async () => {
  const far = await client("Lointaine", { firstName: "Irène", phone: "0611111111" });
  await booking(far, "2026-10-01", "terminee", other);
  const near = await client("Proche", { firstName: "Paul", phone: "0622222222" });
  await booking(near, "2026-10-01", "terminee");
  const mine = await client("Ici");
  await booking(mine, "2026-10-02", "terminee");
  const save = (ctx: AccessContext, phone: string) => updateCustomer(ctx, mine, { lastName: "Ici", phone });
  const refus = await save(only, "06 11 11 11 11").catch((e: Error) => e.message);
  expect(refus).toMatch(/une fiche que vous ne pouvez pas ouvrir/);
  expect(refus).not.toMatch(/Irène|Lointaine/);
  // Client d'ici, ou accès à tous les restaurants : le nom aide à retrouver la fiche.
  await expect(save(only, "0622222222")).rejects.toThrow(/Paul Proche/);
  await expect(save(A.ctx, "0611111111")).rejects.toThrow(/Irène Lointaine/);
});

it("carte de fidélité : pas pour le client d'un autre restaurant, elle ouvrirait sa fiche (C04-336)", async () => {
  const far = await client("Ailleurs", { phone: "0633333333" });
  await booking(far, "2026-10-01", "terminee", other);
  const card = (ctx: AccessContext) => createCardForCustomer(ctx, { customerId: far, establishmentId: est });
  await expect(card(only)).rejects.toThrow(/introuvable/);
  await expect(card(B.ctx)).rejects.toThrow();
  await expect(getCustomer(only, far, TODAY)).rejects.toThrow(/introuvable/);
  expect(await card(A.ctx)).toMatch(/^[A-Z2-9]{10}$/);
  expect((await getCustomer(only, far, TODAY)).customer.id).toBe(far);
});

it("effacement : les demandes de groupe en cours sont annoncées avant d'être supprimées (C04-337)", async () => {
  const id = await client("Groupe", { phone: "0644444444", email: "groupe@exemple.fr" });
  await lead({ phone: "06 44 44 44 44", eventDate: "2026-12-20" });
  await lead({ email: "Groupe@exemple.fr", eventDate: "2026-12-05", guests: 40, establishmentId: other });
  const lost = await lead({ phone: "0644444444" });
  await setLeadStage(A.ctx, lost.id, "perdu");
  await lead({ phone: "0644444444", eventDate: "2026-11-01" });
  await lead({ phone: "0699999999" });
  expect((await leadsToErase(A.ctx, id, TODAY)).map((l) => [l.eventDate, l.guests])).toEqual([
    ["2026-12-05", 40],
    ["2026-12-20", 25],
  ]);
  await expect(leadsToErase({ ...A.ctx, role: "viewer" }, id, TODAY)).rejects.toThrow();
  await expect(leadsToErase(B.ctx, id, TODAY)).rejects.toThrow(/introuvable/);
});

it("habitués à faire revenir : pas ceux qui ont déjà réservé ou attendent un groupe (C04-338)", async () => {
  const regular = async (name: string, o: Record<string, unknown> = {}) => {
    const id = await client(name, o);
    for (const d of ["2026-05-01", "2026-06-01", "2026-07-01"]) await booking(id, d, "terminee");
    return id;
  };
  const gone = await regular("Perdu");
  await booking(gone, "2026-12-10", "annulee");
  await booking(await regular("Attendu"), "2026-12-10", "confirmee");
  await booking(await regular("Demande"), "2026-12-11", "en_attente");
  await regular("Fete", { phone: "0655555555" });
  await lead({ phone: "0655555555" });
  const { atRisk } = await customerAnalysis(A.ctx, est, TODAY);
  expect(atRisk.map((c) => c.name)).toEqual(["Perdu"]);
  // L'adresse et le numéro servent au rapprochement, ils ne partent pas à l'écran.
  expect(atRisk[0]).not.toHaveProperty("email");
  expect(atRisk[0]).not.toHaveProperty("phone");
});

it("résultats d'une newsletter : clients revenus sans réserver et demandes de groupe (C04-339)", async () => {
  const sentAt = new Date("2026-11-01T10:00:00Z");
  const send = async (establishmentId: string, people: { id: string; email: string }[]) => {
    const [c] = await db
      .insert(schema.marketingCampaigns)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId,
        title: "Automne",
        segment: "accord",
        subject: "Bonjour",
        body: "Bonjour à tous",
        status: "envoyee",
        sentAt,
        recipientsCount: people.length,
        createdBy: A.ctx.userId,
      })
      .returning();
    for (const p of people)
      await db.insert(schema.campaignRecipients).values({
        organizationId: A.ctx.organizationId,
        campaignId: c!.id,
        customerId: p.id,
        email: p.email,
        unsubscribeTokenHash: `${c!.id}-${p.id}`,
      });
    return c!.id;
  };
  const person = async (name: string) => {
    const email = `${name.toLowerCase()}@exemple.fr`;
    return { id: await client(name, { email }), email };
  };
  const walk = await person("Marcheur"),
    booked = await person("Reserve"),
    late = await person("Tard"),
    party = await person("Fiesta");
  await stamp(walk.id, "2026-11-05T12:00:00Z");
  await stamp(walk.id, "2026-11-12T12:00:00Z");
  // Tampon pendant sa réservation : déjà compté avec elle.
  await booking(booked.id, "2026-11-08", "terminee", est, new Date("2026-11-02T10:00:00Z"));
  await stamp(booked.id, "2026-11-08T19:30:00Z");
  // Avant l'envoi, après 30 jours, ou dans l'autre restaurant : pas une suite de cet envoi.
  await stamp(late.id, "2026-10-30T12:00:00Z");
  await stamp(late.id, "2026-12-02T12:00:00Z");
  await stamp(late.id, "2026-11-05T12:00:00Z", other);
  const asked = await lead({ email: "Fiesta@exemple.fr" });
  const before = await lead({ email: "fiesta@exemple.fr" });
  const at = (id: string, createdAt: string) =>
    db
      .update(schema.leads)
      .set({ createdAt: new Date(createdAt) })
      .where(eq(schema.leads.id, id));
  await at(asked.id, "2026-11-03T10:00:00Z");
  await at(before.id, "2026-10-20T10:00:00Z");

  const id = await send(est, [walk, booked, late, party]);
  const elsewhere = await send(other, [party]);
  expect((await getCampaign(A.ctx, id, TODAY)).results).toMatchObject({
    bookings: 1,
    honored: 1,
    walkIns: 1,
    groupRequests: 1,
  });
  // Restaurant sans programme de fidélité : rien à mesurer, pas « 0 ».
  const { rows: list } = await listCampaigns(A.ctx, "all");
  expect(list.find((c) => c.id === elsewhere)?.results).toMatchObject({ walkIns: null, groupRequests: 0 });
});
