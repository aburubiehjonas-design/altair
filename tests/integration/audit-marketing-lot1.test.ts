/**
 * Audit Marketing, lot 1 « Fiches clients sûres » (v0.581) :
 * - MK-02 : une réservation publique ne reprend une fiche que si chaque coordonnée tapée est la sienne, et n'y écrit rien ;
 * - MK-25 : l'e-mail est comparé sans tenir compte des majuscules (pas de doublon « Marie@ » / « marie@ ») ;
 * - MK-16 : date et origine de l'accord gardées canal par canal (un désabonnement e-mail ne touche pas WhatsApp) ;
 * - MK-26 : deux scans de la même carte au même instant ne donnent qu'un tampon ;
 * - MK-07 : un habitué qui ne fait que tamponner sa carte n'est pas proposé à l'anonymisation.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createDefaultServices } from "@/lib/services/reservations/reservations-services";
import { createReservation } from "@/lib/services/reservations/reservations";
import { publicBook, saveOnlineSettings } from "@/lib/services/reservations/online-booking";
import { createCustomer, setConsent } from "@/lib/services/reservations/customers";
import { saveProgram } from "@/lib/services/marketing/loyalty";
import { createCardForCustomer, stampCard } from "@/lib/services/marketing/loyalty-cards";
import { upcomingRecords } from "@/lib/services/compliance/retention";
import { consentProof } from "@/lib/reservations/consent-proof";
import { makeTenant, resetTestDatabase } from "./helpers";

const META = { ip: "198.51.100.40", userAgent: "vitest" };
const T0 = new Date("2026-12-14T10:00:00Z");
let A: Awaited<ReturnType<typeof makeTenant>>, est: string, token: string;

const byName = async (lastName: string) =>
  db
    .select()
    .from(schema.customers)
    .where(and(eq(schema.customers.organizationId, A.ctx.organizationId), eq(schema.customers.lastName, lastName)));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Lot1Mkt", "owner", ["haccp", "rh", "achats", "marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Lot1 SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Sûr" })).id;
  await createDefaultServices(A.ctx, est, { serviceCapacity: 500 });
  token = (
    await saveOnlineSettings(A.ctx, {
      establishmentId: est,
      enabled: true,
      maxCovers: 8,
      autoConfirm: true,
      leadMinutes: 60,
      days: 30,
      message: "",
    })
  ).onlineToken!;
});
afterAll(async () => {
  await pool.end();
});

describe("audit Marketing lot 1 (v0.581)", () => {
  it("MK-02 : téléphone d'un client + e-mail inconnu : la fiche du client reste intacte, une fiche séparée est créée", async () => {
    const marie = await createCustomer(A.ctx, { lastName: "Vraie", firstName: "Marie", phone: "06 33 33 33 33" });
    await publicBook(
      token,
      {
        day: "2026-12-16",
        time: "20:00",
        covers: 2,
        name: "Intrus",
        firstName: "X",
        phone: "06 33 33 33 33",
        email: "intrus@example.com",
        consentEmail: "1",
        consentWhatsapp: undefined,
      },
      META,
      T0,
    );
    const [after] = await byName("Vraie");
    expect(after).toMatchObject({ email: null, consentEmail: false, consentEmailAt: null });
    const [intrus] = await byName("Intrus");
    expect(intrus!.id).not.toBe(marie.id);
    expect(intrus).toMatchObject({
      email: "intrus@example.com",
      consentEmail: true,
      consentEmailSource: "reservation_en_ligne",
    });
    const resas = await db
      .select({ customerId: schema.reservations.customerId })
      .from(schema.reservations)
      .where(
        and(eq(schema.reservations.organizationId, A.ctx.organizationId), eq(schema.reservations.name, "X Intrus")),
      );
    expect(resas.map((r) => r.customerId)).toEqual([intrus!.id]);
  });

  it("MK-02 / MK-25 : mêmes téléphone et e-mail (majuscules comprises) : la fiche existante est reprise", async () => {
    const paul = await createCustomer(A.ctx, {
      lastName: "Habitue",
      firstName: "Paul",
      phone: "06 44 44 44 44",
      email: "paul@example.com",
    });
    await publicBook(
      token,
      {
        day: "2026-12-16",
        time: "20:30",
        covers: 2,
        name: "Habitue",
        firstName: "Paul",
        phone: "06 44 44 44 44",
        email: "Paul@Example.com",
        consentEmail: undefined,
        consentWhatsapp: undefined,
      },
      { ...META, ip: "198.51.100.41" },
      T0,
    );
    expect((await byName("Habitue")).map((c) => c.id)).toEqual([paul.id]);
    // Saisie par l'équipe : l'e-mail retrouvé sans tenir compte des majuscules, aucune nouvelle fiche.
    await createReservation(A.ctx, {
      establishmentId: est,
      day: "2026-12-17",
      time: "12:30",
      covers: 2,
      name: "Habitue",
      email: "PAUL@example.com",
    });
    expect((await byName("Habitue")).map((c) => c.id)).toEqual([paul.id]);
  });

  it("MK-16 : chaque canal garde sa date et son origine", async () => {
    const c = await createCustomer(A.ctx, {
      lastName: "Preuve",
      phone: "06 55 55 55 55",
      email: "preuve@example.com",
    });
    const t1 = new Date("2026-12-01T09:00:00Z"),
      t2 = new Date("2026-12-10T09:00:00Z");
    await setConsent(A.ctx, c.id, { email: true, sms: false, whatsapp: true, source: "oral" }, t1);
    await setConsent(A.ctx, c.id, { email: false, sms: false, whatsapp: true, source: "oral" }, t2);
    const [p] = await byName("Preuve");
    expect(p).toMatchObject({
      consentEmail: false,
      consentEmailAt: t2,
      consentEmailSource: "retrait",
      consentWhatsapp: true,
      consentWhatsappAt: t1,
      consentWhatsappSource: "oral",
      consentSmsAt: null,
    });
    expect(consentProof(null, { email: true, sms: false }, t1, "site")).toEqual({
      consentEmailAt: t1,
      consentEmailSource: "site",
    });
  });

  it("MK-26 et MK-07 : un seul tampon pour deux scans simultanés ; l'habitué de la carte n'est pas à anonymiser", async () => {
    await saveProgram(A.ctx, {
      establishmentId: est,
      active: true,
      visitsPerReward: 5,
      rewardLabel: "Café offert",
      startsOn: "2026-12-01",
    });
    const fidele = await createCustomer(A.ctx, { lastName: "Fidele", phone: "06 66 66 66 66" });
    const card = await createCardForCustomer(A.ctx, { establishmentId: est, customerId: fidele.id });
    const code = typeof card === "string" ? card : (card as { code: string }).code;
    const now = new Date("2026-12-18T12:00:00Z");
    const results = await Promise.allSettled([
      stampCard(A.ctx, code, "2026-12-18", now),
      stampCard(A.ctx, code, "2026-12-18", now),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const events = await db.select().from(schema.loyaltyEvents).where(eq(schema.loyaltyEvents.customerId, fidele.id));
    expect(events).toHaveLength(1);

    // Fiche ancienne (créée il y a 4 ans), mais un tampon récent : pas proposée à l'anonymisation (36 mois).
    const old = new Date("2022-11-01T10:00:00Z");
    const oublie = await createCustomer(A.ctx, { lastName: "Oublie", phone: "06 77 77 77 77" });
    for (const id of [fidele.id, oublie.id])
      await db.update(schema.customers).set({ createdAt: old, updatedAt: old }).where(eq(schema.customers.id, id));
    const due = (await upcomingRecords(A.ctx, "clients", new Date("2026-12-18T12:00:00Z"))).map((d) => d.id);
    expect(due).toContain(oublie.id);
    expect(due).not.toContain(fidele.id);
  });
});
