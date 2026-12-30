import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createCustomer, getCustomer } from "@/lib/services/reservations/customers";
import { saveProgram } from "@/lib/services/marketing/loyalty";
import { ensureSignupCode, publicSignup } from "@/lib/services/marketing/loyalty-cards";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Limites atteintes par un usage normal : grande table, client très fidèle (audit 360°, chantier 04, tours 181 à 183). */
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
const TODAY = "2026-12-18";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Limites", "owner", ["haccp", "rh", "achats", "marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Limites SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Grand Midi" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("limites atteintes par un usage normal", () => {
  it("C04-442 : une grande table s'inscrit sur le Wi-Fi du restaurant, une rafale reste refusée", async () => {
    await saveProgram(A.ctx, {
      establishmentId: est,
      active: true,
      visitsPerReward: 10,
      rewardLabel: "Café offert",
      startsOn: "2026-12-01",
    });
    const code = await ensureSignupCode(A.ctx, est);
    const inscrire = (i: number) =>
      publicSignup(
        code,
        { firstName: "Client", lastName: `Fictif ${i}`, email: `table${i}.test@example.com` },
        { ip: "203.0.113.7" },
      );
    for (let i = 0; i < 20; i++) expect((await inscrire(i)).card).toBeTruthy();
    await expect(inscrire(20)).rejects.toThrow(/Trop de demandes/);
  });

  it("C04-443 : au-delà de 200 réservations, les chiffres du client restent entiers", async () => {
    const c = await createCustomer(A.ctx, { lastName: "Test Habitué", email: "habitue.test@example.com" });
    const jour = (i: number) => new Date(Date.UTC(2026, 11, 10 - i, 11)).toISOString();
    await db.insert(schema.reservations).values(
      Array.from({ length: 230 }, (_, i) => ({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        customerId: c.id,
        name: "Test Habitué",
        createdBy: A.ctx.userId,
        day: jour(i).slice(0, 10),
        time: "12:00",
        startsAt: new Date(jour(i)),
        endsAt: new Date(Date.parse(jour(i)) + 3_600_000),
        covers: 2,
        status: i >= 225 ? "no_show" : i >= 220 ? "annulee" : "terminee",
        source: "telephone" as const,
      })),
    );
    const { history, stats } = await getCustomer(A.ctx, c.id, TODAY);
    expect(history).toHaveLength(200);
    expect(stats).toMatchObject({
      bookings: 230,
      visits: 220,
      covers: 440,
      noShows: 5,
      cancelled: 5,
      firstVisit: jour(219).slice(0, 10),
      lastVisit: "2026-12-10",
    });
  });
});
