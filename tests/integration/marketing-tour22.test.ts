import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createCustomer, setConsent } from "@/lib/services/reservations/customers";
import { adjustLoyalty, customerCounts, redeemReward, saveProgram } from "@/lib/services/marketing/loyalty";
import { segmentCounts } from "@/lib/services/marketing/marketing";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TODAY = "2026-11-30";

async function visit(customerId: string, day: string) {
  const at = new Date(`${day}T19:00:00Z`);
  const [r] = await db
    .insert(schema.reservations)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      customerId,
      day,
      time: "20:00",
      startsAt: at,
      endsAt: new Date(at.getTime() + 7_200_000),
      covers: 2,
      status: "terminee",
      name: "Client test",
      createdBy: A.ctx.userId,
    })
    .returning({ id: schema.reservations.id });
  return r!.id;
}
const rule = (startsOn: string) => ({
  establishmentId: est,
  active: true,
  visitsPerReward: 3,
  rewardLabel: "Dessert offert",
  startsOn,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour 22");
  const co = await createCompany(A.ctx, { legalName: "Exemple SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("fidélité : nouvelle date de départ", () => {
  it("un client récompensé repart de zéro, sans dette ; ses tampons restants ne sont pas perdus", async () => {
    const lea = (await createCustomer(A.ctx, { firstName: "Léa", lastName: "Essai" })).id;
    const marc = (await createCustomer(A.ctx, { firstName: "Marc", lastName: "Essai" })).id;
    await saveProgram(A.ctx, rule("2026-08-01"));
    for (const d of ["2026-09-01", "2026-09-15", "2026-10-01"]) await visit(lea, d);
    await redeemReward(A.ctx, { establishmentId: est, customerId: lea }, TODAY);
    await adjustLoyalty(A.ctx, { establishmentId: est, customerId: marc, visits: 2, reason: "Sans réserver" }, TODAY);
    await db
      .update(schema.loyaltyEvents)
      .set({ createdAt: new Date("2026-10-02T12:00:00Z") })
      .where(eq(schema.loyaltyEvents.establishmentId, est));

    const p = await saveProgram(A.ctx, rule("2026-11-01"));
    const of = (id: string) => customerCounts(A.ctx.organizationId, p, id, TODAY);
    expect((await of(lea)).state).toEqual({ balance: 0, available: 0, progress: 0, toNext: 3 });
    expect(await of(lea)).toMatchObject({ rewards: 1 });
    await visit(lea, "2026-11-10");
    expect((await of(lea)).state).toMatchObject({ progress: 1, toNext: 2 });
    expect((await of(marc)).state).toMatchObject({ progress: 2, toNext: 1 });
  });

  it("solde négatif après une venue corrigée : un tampon passe, un retrait reste refusé", async () => {
    const id = (await createCustomer(A.ctx, { firstName: "Paul", lastName: "Essai" })).id;
    const days = ["2026-11-02", "2026-11-03", "2026-11-04"];
    const visits = [];
    for (const d of days) visits.push(await visit(id, d));
    await redeemReward(A.ctx, { establishmentId: est, customerId: id }, TODAY);
    await db
      .update(schema.reservations)
      .set({ status: "no_show" })
      .where(and(eq(schema.reservations.id, visits[0]!), eq(schema.reservations.customerId, id)));
    await db.update(schema.reservations).set({ status: "no_show" }).where(eq(schema.reservations.id, visits[1]!));
    const move = (n: number) =>
      adjustLoyalty(A.ctx, { establishmentId: est, customerId: id, visits: n, reason: `Essai ${n}` }, TODAY);
    expect(await move(1)).toMatchObject({ balance: -1, progress: 0 });
    await expect(move(-1)).rejects.toThrow(/négatif/);
  });
});

describe("newsletter : deux fiches à la même adresse", () => {
  it("un client venu récemment sous sa deuxième fiche n'est pas « à faire revenir »", async () => {
    const mk = async (lastName: string) => {
      const c = await createCustomer(A.ctx, { firstName: "Zoé", lastName, email: "zoe.essai@example.com" });
      return c.id;
    };
    const old = await mk("Essai");
    const [recent] = await db
      .insert(schema.customers)
      .values({ organizationId: A.ctx.organizationId, lastName: "Bis", email: "ZOE.essai@example.com" })
      .returning({ id: schema.customers.id });
    for (const id of [old, recent!.id]) await setConsent(A.ctx, id, { email: true, sms: false, source: "ecrit" });
    await visit(old, "2026-05-02");
    expect(await segmentCounts(A.ctx, est, TODAY)).toMatchObject({ accord: 1, inactifs: 1 });
    await visit(recent!.id, "2026-11-28");
    await visit(recent!.id, "2026-11-29");
    expect(await segmentCounts(A.ctx, est, TODAY)).toMatchObject({ accord: 1, inactifs: 0, habitues: 1 });
  });
});
