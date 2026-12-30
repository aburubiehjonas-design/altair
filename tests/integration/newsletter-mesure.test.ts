import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createCustomer, getCustomer, setConsent } from "@/lib/services/reservations/customers";
import {
  createCampaign,
  getCampaign,
  recordClick,
  recordOpen,
  sendCampaign,
  stopTracking,
  unsubscribeInfo,
} from "@/lib/services/marketing/marketing";
import { brandedHtml } from "@/lib/mail/layout";
import { GET as openGet } from "@/app/api/campagne/ouverture/[jeton]/route";
import { GET as clickGet } from "@/app/api/campagne/lien/[jeton]/[n]/route";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TODAY = "2026-11-28";
const ids: Record<string, string> = {};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Mesure");
  const co = await createCompany(A.ctx, { legalName: "Mesure SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Mesure" })).id;
  const mk = async (k: string, email: string, tracking: boolean) => {
    const c = await createCustomer(A.ctx, { lastName: `Test ${k}`, firstName: k, email });
    await setConsent(A.ctx, c.id, { email: true, sms: false, tracking, source: "ecrit" });
    ids[k] = c.id;
  };
  await mk("Ana", "ana.test@example.com", true);
  await mk("Bob", "bob.test@example.com", false);
  await db.insert(schema.integrationConnections).values({
    organizationId: A.ctx.organizationId,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "resto.test@example.com", senderName: "La Mesure", appUrl: "https://altair.example" },
  });
});
afterAll(async () => {
  await pool.end();
});

describe("newsletter : ouvertures, clics et réservations, avec accord séparé (CNIL)", () => {
  it("la mesure exige l'accord e-mail et se retire seule", async () => {
    const c = await createCustomer(A.ctx, { lastName: "Sans", email: "sans.test@example.com" });
    await setConsent(A.ctx, c.id, { email: false, sms: false, tracking: true, source: null });
    expect((await getCustomer(A.ctx, c.id, TODAY)).customer.consentEmailTracking).toBe(false);
  });

  it("pixel et liens suivis seulement pour le client d'accord ; stats et retrait", async () => {
    const camp = await createCampaign(A.ctx, {
      establishmentId: est,
      title: "Soirée jazz",
      segment: "accord",
      subject: "Soirée jazz",
      body: "Bonjour {prénom},\n\nRéservez ici : https://resto.example/reserver.\n\nMenu https://resto.example/menu",
    });
    expect(await sendCampaign(A.ctx, camp.id, TODAY)).toEqual({ recipients: 2, heldUntil: null, left: 0 });
    const mails = await db
      .select()
      .from(schema.emailOutbox)
      .where(and(eq(schema.emailOutbox.organizationId, A.ctx.organizationId), eq(schema.emailOutbox.kind, "campagne")));
    const ana = mails.find((m) => m.toEmail === "ana.test@example.com")!;
    const bob = mails.find((m) => m.toEmail === "bob.test@example.com")!;
    // Sans accord : liens d'origine, aucun pixel, pas de mention de mesure.
    expect(bob.trackingPixel).toBeNull();
    expect(bob.text).toContain("https://resto.example/reserver.");
    expect(bob.text).not.toMatch(/mesurons/);
    // Avec accord : liens suivis, pixel, information et moyen d'arrêter.
    expect(ana.text).not.toContain("https://resto.example/");
    expect(ana.text).toMatch(/nous mesurons l'ouverture/);
    const track = /api\/campagne\/ouverture\/([\w-]+)/.exec(ana.trackingPixel!)![1]!;
    expect(ana.text).toContain(`https://altair.example/api/campagne/lien/${track}/0.`);
    expect(ana.text).toContain(`https://altair.example/api/campagne/lien/${track}/1`);
    expect(brandedHtml(ana.text, { subject: "x", sender: "y", platform: false, pixel: ana.trackingPixel })).toContain(
      `<img src="${ana.trackingPixel}" width="1" height="1"`,
    );
    const recips = await db
      .select()
      .from(schema.campaignRecipients)
      .where(eq(schema.campaignRecipients.campaignId, camp.id));
    expect(recips.filter((r) => r.trackTokenHash).length).toBe(1);
    expect(recips.every((r) => r.trackTokenHash !== track)).toBe(true);

    // Ouverture (pixel) puis clic : lien d'origine, jamais une adresse reçue.
    const img = await openGet(new Request("https://x"), { params: Promise.resolve({ jeton: track }) });
    expect(img.headers.get("content-type")).toBe("image/gif");
    await recordOpen(track);
    const go = await clickGet(new Request("https://x"), { params: Promise.resolve({ jeton: track, n: "1" }) });
    expect(go.status).toBe(302);
    expect(go.headers.get("location")).toBe("https://resto.example/menu");
    expect(await recordClick(track, 9)).toBeNull();
    expect(await recordClick("faux", 0)).toBeNull();
    const bad = await clickGet(new Request("https://x"), { params: Promise.resolve({ jeton: "faux", n: "0" }) });
    expect(bad.headers.get("location")).not.toContain("resto.example");

    // Réservation après le clic : comptée « grâce au mail ».
    const at = new Date(Date.now() + 60_000);
    await db.insert(schema.reservations).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      customerId: ids.Ana!,
      day: "2026-12-10",
      time: "20:00",
      startsAt: new Date("2026-12-10T19:00:00Z"),
      endsAt: new Date("2026-12-10T21:00:00Z"),
      covers: 2,
      status: "confirmee",
      name: "Ana",
      createdBy: A.ctx.userId,
      createdAt: at,
    });
    const r = (await getCampaign(A.ctx, camp.id, TODAY)).results!;
    expect(r).toMatchObject({ measured: 1, opened: 1, clicked: 1, bookedAfterClick: 1, bookings: 1 });
    const row = (
      await db.select().from(schema.campaignRecipients).where(eq(schema.campaignRecipients.customerId, ids.Ana!))
    )[0]!;
    expect(row.opens).toBe(2);
    expect(row.clicks).toBe(1);
    // Audit sécurité N-12 : un lien appelé en boucle ne gonfle pas les compteurs au-delà du plafond ; l'adresse reste rendue.
    for (let i = 0; i < 60; i++) await recordOpen(track);
    for (let i = 0; i < 60; i++) expect(await recordClick(track, 0)).toBe("https://resto.example/reserver");
    const capped = (
      await db.select().from(schema.campaignRecipients).where(eq(schema.campaignRecipients.customerId, ids.Ana!))
    )[0]!;
    expect(capped.opens).toBe(50);
    expect(capped.clicks).toBe(50);

    // Retrait de la seule mesure depuis la page de désabonnement : plus rien n'est noté, l'accord e-mail reste.
    const unsub = /desabonnement#jeton=([\w-]+)/.exec(ana.text)![1]!;
    expect(await unsubscribeInfo(unsub)).toEqual({ establishment: "La Mesure", done: false, measured: true });
    expect(await stopTracking(unsub)).toBe(true);
    expect(await unsubscribeInfo(unsub)).toMatchObject({ measured: false });
    const fiche = (await getCustomer(A.ctx, ids.Ana!, TODAY)).customer;
    expect(fiche).toMatchObject({ consentEmail: true, consentEmailTracking: false });
    await recordOpen(track);
    expect(await recordClick(track, 0)).toBe("https://resto.example/reserver");
    const after = (
      await db.select().from(schema.campaignRecipients).where(eq(schema.campaignRecipients.customerId, ids.Ana!))
    )[0]!;
    expect(after.opens).toBe(50);
    expect(after.clicks).toBe(50);
  });
});
