import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { seal } from "@/lib/auth/secret-box";
import { segmentCounts } from "@/lib/services/marketing/marketing";
import { whatsappContacts } from "@/lib/services/marketing/whatsapp";
import { publicBook, saveOnlineSettings } from "@/lib/services/reservations/online-booking";
import { offerFreedPlace } from "@/lib/services/reservations/waitlist-offer";
import { resolveReviewQr } from "@/lib/services/marketing/review-platforms";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const C = schema.customers;
const OLD = new Date("2026-09-01T10:00:00Z"),
  LATER = new Date("2026-10-01T10:00:00Z");

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour 25", "owner", ["haccp", "rh", "achats", "marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Exemple SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  await db
    .update(schema.establishments)
    .set({ contactPhone: "01 23 45 67 89" })
    .where(eq(schema.establishments.id, est));
  await db.insert(schema.integrationConnections).values({
    organizationId: A.org.id,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "bistrot@example.com", senderName: "Le Bistrot", appUrl: "http://localhost:3000" },
  });
});
afterAll(async () => {
  await pool.end();
});

const yes = (at: Date) => ({
  consentEmail: true,
  consentWhatsapp: true,
  consentAt: at,
  consentEmailAt: at,
  consentWhatsappAt: at,
  consentEmailSource: "oral" as const,
  consentWhatsappSource: "oral" as const,
});
const no = (at: Date) => ({
  consentAt: at,
  consentEmailAt: at,
  consentWhatsappAt: at,
  consentEmailSource: "desabonnement" as const,
  consentWhatsappSource: "retrait" as const,
});
const reached = async () => ({
  email: (await segmentCounts(A.ctx, est, "2026-12-24")).accord,
  whatsapp: (await whatsappContacts(A.ctx, est)).length,
});

describe("refus ancien porté par une fiche en double", () => {
  it("un refus plus récent sur l'autre fiche arrête les envois ; un accord redonné ensuite les reprend", async () => {
    const who = { organizationId: A.org.id, lastName: "Essai" };
    const [seen] = await db
      .insert(C)
      .values({ ...who, email: "lea@example.com", phone: "+33612345678", ...yes(OLD) })
      .returning({ id: C.id });
    expect(await reached()).toEqual({ email: 1, whatsapp: 1 });
    // Fiche jumelle sans réponse aux accords : elle ne vaut pas refus.
    await db.insert(C).values({ ...who, email: "lea@example.com", phone: "+33612345678" });
    expect(await reached()).toEqual({ email: 1, whatsapp: 1 });

    await db.insert(C).values({ ...who, email: "Lea@Example.com", phone: "0612345678", ...no(LATER) });
    expect(await reached()).toEqual({ email: 0, whatsapp: 0 });

    await db
      .update(C)
      .set(yes(new Date("2026-11-01T10:00:00Z")))
      .where(eq(C.id, seen!.id));
    expect(await reached()).toEqual({ email: 1, whatsapp: 1 });
  });
});

describe("place libérée proposée à la liste d'attente", () => {
  const day = "2027-03-12";
  const startsAt = new Date(`${day}T11:30:00Z`);
  const freed = () => ({ id: crypto.randomUUID(), establishmentId: est, day, time: "12:30", covers: 4, startsAt });
  it("jamais après l'heure de la table ; sinon l'e-mail donne le téléphone du restaurant", async () => {
    await db.insert(schema.reservationWaitlist).values({
      organizationId: A.org.id,
      establishmentId: est,
      day,
      timeFrom: "12:00",
      timeTo: "13:00",
      covers: 2,
      name: "Alice Exemple",
      email: "alice@example.com",
      createdBy: A.ctx.userId,
    });
    const offer = (now: string) => db.transaction((tx) => offerFreedPlace(tx, A.ctx, freed(), new Date(now)));
    expect(await offer(`${day}T21:00:00Z`)).toBeNull();
    const res = await db.transaction(async (tx) => {
      const [r] = await tx
        .insert(schema.reservations)
        .values({
          organizationId: A.org.id,
          establishmentId: est,
          day,
          time: "12:30",
          startsAt,
          endsAt: new Date(startsAt.getTime() + 7_200_000),
          covers: 4,
          status: "annulee",
          name: "Partant",
          createdBy: A.ctx.userId,
        })
        .returning({ id: schema.reservations.id });
      return offerFreedPlace(tx, A.ctx, { ...freed(), id: r!.id }, new Date(`${day}T08:00:00Z`));
    });
    expect(res?.name).toBe("Alice Exemple");
    const [mail] = await db
      .select()
      .from(schema.emailOutbox)
      .where(eq(schema.emailOutbox.kind, "reservation_liste_attente"));
    expect(mail!.text).toContain("01 23 45 67 89");
  });
});

describe("accord coché en réservant", () => {
  it("est écrit au journal, sans l'adresse du client", async () => {
    await db.insert(schema.reservationServices).values({
      organizationId: A.org.id,
      establishmentId: est,
      name: "Dîner",
      firstTime: "19:00",
      lastTime: "21:00",
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      slotCapacity: 20,
    });
    const s = await saveOnlineSettings(A.ctx, {
      establishmentId: est,
      enabled: true,
      maxCovers: 8,
      autoConfirm: false,
      leadMinutes: 0,
      days: 60,
    });
    await publicBook(
      s.onlineToken!,
      {
        day: "2026-12-30",
        time: "20:00",
        covers: 2,
        name: "Nouveau",
        phone: "0611111111",
        email: "nouveau@example.com",
        consentEmail: true,
      },
      { ip: null, userAgent: null },
      new Date("2026-12-24T10:00:00Z"),
    );
    const rows = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "customer.consent")));
    expect(rows.map((r) => r.after)).toEqual([{ consentEmail: true, source: "reservation_en_ligne" }]);
  });
});

describe("QR code d'avis", () => {
  it("mène à la page d'avis même quand le scan ne peut pas être compté", async () => {
    const token = "jeton-de-test-000000";
    const url = "https://g.page/r/bistrot/review";
    await db
      .insert(schema.reputationSettings)
      .values({ establishmentId: est, organizationId: A.org.id, reviewUrl: url, qrToken: token });
    const broken = new Proxy(db, {
      get: (t, k) =>
        k === "insert"
          ? () => {
              throw new Error("écriture impossible");
            }
          : Reflect.get(t, k),
    });
    expect(await resolveReviewQr(token, new Date(), broken)).toEqual({ url, platform: "google" });
  });
});
