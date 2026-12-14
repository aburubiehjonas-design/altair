/**
 * Marketing › Réservations Google + WhatsApp (v0.445) : accords pris en réservant, bouton « Réserver » posé sur la fiche
 * Google (faux Google), réservations à venir, WhatsApp (numéro, connexion, file plafonnée, envoi, déconnexion), droits et
 * isolation. Ni Google ni Meta ne sont JAMAIS appelés : faux serveurs injectés.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { GoogleFetcher } from "@/lib/google/business";
import type { WaFetcher } from "@/lib/whatsapp/cloud";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { beginGoogleConnect, finishGoogleConnect, type HttpFetcher } from "@/lib/services/google-account";
import { setEstablishmentLocation } from "@/lib/services/google-business";
import { createDefaultServices } from "@/lib/services/reservations";
import { publicBook, publicBookingPage, saveOnlineSettings } from "@/lib/services/online-booking";
import { getGoogleButton, placeGoogleButton } from "@/lib/services/google-booking-button";
import { bookingClients, upcomingReservations } from "@/lib/services/reservations-google";
import { connectCloud, deliverWhatsappPending, disconnectCloud, getWhatsapp, queueAnnouncement, saveContactPhone, saveMonthlyCap } from "@/lib/services/whatsapp";
import { anonymizeCustomer } from "@/lib/services/customers";
import { makeTenant, resetTestDatabase } from "./helpers";

process.env.ALTAIR_ENCRYPTION_KEY = process.env.ALTAIR_ENCRYPTION_KEY ?? "a".repeat(64);
process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client.apps.googleusercontent.com";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-client-secret";
process.env.APP_URL = "https://altair.test";

const ORIGIN = "https://altair.test";
const SCOPE = "https://www.googleapis.com/auth/business.manage";
const ACCESS = "ya29.access-token-SECRET";
const res = (status: number, body: unknown): Awaited<ReturnType<GoogleFetcher>> => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
let links: Record<string, unknown>[] = [{ name: "locations/10/placeActionLinks/autre", uri: "https://plateforme.example/resa", placeActionType: "DINING_RESERVATION", providerType: "AGGREGATOR_3P", isEditable: false }];
const gCalls: string[] = [];
const fake: GoogleFetcher = async (url, init) => {
  const u = new URL(url);
  if (u.host === "oauth2.googleapis.com" && u.pathname === "/token")
    return res(200, { access_token: ACCESS, expires_in: 3600, refresh_token: "1//refresh-SECRET", scope: `openid email profile ${SCOPE}` });
  if (init.headers.Authorization !== `Bearer ${ACCESS}`) return res(401, {});
  if (u.host === "openidconnect.googleapis.com") return res(200, { email: "fiche@gmail.com", email_verified: true, name: "Fiche" });
  if (u.pathname === "/v1/accounts") return res(200, { accounts: [{ name: "accounts/1" }] });
  if (u.pathname === "/v1/accounts/1/locations") return res(200, { locations: [{ name: "locations/10", title: "Le Bistrot" }] });
  if (u.pathname === "/v1/locations/10") return res(200, { title: "Le Bistrot" });
  if (u.host === "mybusinessplaceactions.googleapis.com") {
    gCalls.push(`${init.method} ${u.pathname}`);
    if (u.pathname === "/v1/locations/10/placeActionLinks" && init.method === "GET") return res(200, { placeActionLinks: links });
    if (u.pathname === "/v1/locations/10/placeActionLinks" && init.method === "POST") {
      const b = JSON.parse(init.body!) as Record<string, unknown>;
      const l = { ...b, name: "locations/10/placeActionLinks/altair", providerType: "MERCHANT", isEditable: true };
      links = [...links, l];
      return res(200, l);
    }
    if (u.pathname === "/v1/locations/10/placeActionLinks/altair" && init.method === "PATCH") {
      const b = JSON.parse(init.body!) as Record<string, unknown>;
      links = links.map((l) => (l.name === "locations/10/placeActionLinks/altair" ? { ...l, ...b } : l));
      return res(200, links.find((l) => l.name === "locations/10/placeActionLinks/altair"));
    }
  }
  return res(404, {});
};
const http: HttpFetcher = async (url, init) => {
  const r = await fake(url, { method: (init?.method ?? "GET") as "GET" | "POST", headers: init?.headers ?? {}, body: init?.body });
  return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => JSON.parse(await r.text()) as unknown };
};

const WA_TOKEN = "EAAG-meta-token-SECRET";
const sent: { to: string; body: Record<string, unknown> }[] = [];
let waFail: number | null = null;
const wa: WaFetcher = async (url, init) => {
  const u = new URL(url);
  const r = (status: number, body: unknown) => ({ status, text: async () => JSON.stringify(body) });
  if (init.headers.Authorization !== `Bearer ${WA_TOKEN}`) return r(401, { error: { code: 190, message: "Invalid OAuth access token" } });
  if (u.pathname === "/v23.0/111222333/message_templates")
    return r(200, { data: [
      { name: "soiree_jazz", language: "fr", status: "APPROVED", category: "MARKETING", components: [{ type: "BODY", text: "Bonjour {{1}}, soirée jazz le {{2}} !" }] },
      { name: "en_revue", language: "fr", status: "PENDING", category: "MARKETING", components: [{ type: "BODY", text: "Bientôt" }] },
    ] });
  if (u.pathname === "/v23.0/444555666/messages" && init.method === "POST") {
    if (waFail) return r(waFail, { error: { code: waFail === 429 ? 130429 : 131026, message: "refus" } });
    const body = JSON.parse(init.body!) as Record<string, unknown>;
    sent.push({ to: String(body.to), body });
    return r(200, { messages: [{ id: `wamid.${sent.length}` }] });
  }
  return r(404, {});
};

const T0 = new Date("2026-12-14T10:00:00Z");
const META = { ip: "198.51.100.9", userAgent: "vitest" };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>, est: string, est2: string, token: string;

beforeAll(async () => {
  vi.stubGlobal("fetch", () => { throw new Error("Appel réseau réel interdit dans les tests"); });
  await resetTestDatabase();
  A = await makeTenant("ResaGoogle");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Resa SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Sans fiche" })).id;
  await createDefaultServices(A.ctx, est);
  token = (await saveOnlineSettings(A.ctx, { establishmentId: est, enabled: false, maxCovers: 8, autoConfirm: true, leadMinutes: 60, days: 30, message: "" })).onlineToken!;
  const { url, cookie } = beginGoogleConnect(A.ctx, T0);
  await finishGoogleConnect(A.ctx, { code: "code-ok", state: new URL(url).searchParams.get("state") }, cookie, db, http, T0);
  await setEstablishmentLocation(A.ctx, est, "accounts/1/locations/10", T0, db, fake);
});
afterAll(async () => { vi.unstubAllGlobals(); await pool.end(); });

describe("bouton « Réserver » de la fiche Google", () => {
  it("page fermée : pose refusée sans appel ; fiche non reliée ; autre organisation et droits refusés", async () => {
    await expect(placeGoogleButton(A.ctx, est, ORIGIN, db, fake, T0)).rejects.toThrow(/Ouvrez d'abord/);
    expect(gCalls.filter((c) => !c.startsWith("GET"))).toEqual([]);
    expect(await getGoogleButton(A.ctx, est2, ORIGIN, db, fake, T0)).toEqual({ google: "non_relie", pageOpen: false });
    await expect(placeGoogleButton(A.ctx, est2, ORIGIN, db, fake, T0)).rejects.toThrow(/Reliez d'abord/);
    await expect(getGoogleButton(B.ctx, est, ORIGIN, db, fake, T0)).rejects.toThrow();
    await expect(placeGoogleButton({ ...A.ctx, role: "chef" }, est, ORIGIN, db, fake, T0)).rejects.toThrow(PermissionDeniedError);
  });

  it("page ouverte : crée le lien préféré, audit ; reposer = aucun envoi ; lien modifié chez Google = remis", async () => {
    await saveOnlineSettings(A.ctx, { establishmentId: est, enabled: true, maxCovers: 8, autoConfirm: true, leadMinutes: 60, days: 30, message: "" });
    const before = await getGoogleButton(A.ctx, est, ORIGIN, db, fake, T0);
    expect(before).toMatchObject({ google: "relie", pageOpen: true, placed: false, ours: `${ORIGIN}/reserver/${token}/bouton/google` });
    expect(before.google === "relie" && before.links[0]).toMatchObject({ provider: "plateforme", uri: "https://plateforme.example/resa" });
    const r = await placeGoogleButton(A.ctx, est, ORIGIN, db, fake, T0);
    expect(r.action).toBe("create");
    expect(links.at(-1)).toMatchObject({ uri: `${ORIGIN}/reserver/${token}/bouton/google`, placeActionType: "DINING_RESERVATION", isPreferred: true });
    const [bc] = await db.select().from(schema.bookingChannels).where(eq(schema.bookingChannels.establishmentId, est));
    expect(bc!.googleLinkName).toBe("locations/10/placeActionLinks/altair");
    const audit = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "google.booking_button")));
    expect(audit).toHaveLength(1);
    expect(await getGoogleButton(A.ctx, est, ORIGIN, db, fake, T0)).toMatchObject({ placed: true });

    const writes = gCalls.filter((c) => !c.startsWith("GET")).length;
    expect((await placeGoogleButton(A.ctx, est, ORIGIN, db, fake, T0)).action).toBe("ok");
    expect(gCalls.filter((c) => !c.startsWith("GET")).length).toBe(writes);

    links = links.map((l) => (l.name === "locations/10/placeActionLinks/altair" ? { ...l, uri: "https://ancien.example" } : l));
    expect((await placeGoogleButton(A.ctx, est, ORIGIN, db, fake, T0)).action).toBe("update");
    expect(gCalls.at(-1)).toBe("PATCH /v1/locations/10/placeActionLinks/altair");
    expect(await getGoogleButton(A.ctx, est, ORIGIN, db, fake, T0)).toMatchObject({ placed: true });
  });
});

describe("accords pris en réservant et réservations à venir", () => {
  it("cases non cochées = aucun accord ; cochées = e-mail (si adresse) et WhatsApp, origine « réservation en ligne »", async () => {
    const page = await publicBookingPage(token, T0);
    expect(page).toMatchObject({ whatsapp: null });
    await publicBook(token, { day: "2026-12-16", time: "20:00", covers: 3, name: "Sans Accord", phone: "0611111111", email: "sans@example.com" }, META, T0);
    await publicBook(token, { day: "2026-12-16", time: "20:30", covers: 2, name: "Martin", firstName: "Léa", phone: "06 22 22 22 22", email: "lea@example.com", consentEmail: "1", consentWhatsapp: "1" }, { ...META, ip: "198.51.100.10" }, T0);
    await publicBook(token, { day: "2026-12-17", time: "19:30", covers: 4, name: "Petit", firstName: "Paul", phone: "0633333333", email: null, consentEmail: true, consentWhatsapp: true }, { ...META, ip: "198.51.100.11" }, T0);
    const rows = await db.select().from(schema.customers).where(eq(schema.customers.organizationId, A.ctx.organizationId));
    const consent = (n: string) => { const c = rows.find((x) => x.lastName === n)!; return { e: c.consentEmail, w: c.consentWhatsapp, s: c.consentSource }; };
    expect(consent("Sans Accord")).toEqual({ e: false, w: false, s: null });
    expect(consent("Martin")).toEqual({ e: true, w: true, s: "reservation_en_ligne" });
    expect(consent("Petit")).toEqual({ e: false, w: true, s: "reservation_en_ligne" });
  });

  it("à venir sur 14 jours : couverts par jour ; clients d'accord comptés ; autre organisation refusée", async () => {
    const up = await upcomingReservations(A.ctx, est, "2026-12-14");
    expect(up.days.map((d) => [d.day, d.covers])).toEqual([["2026-12-16", 5], ["2026-12-17", 4]]);
    const cl = await bookingClients(A.ctx, est, "2026-12-14");
    expect(cl).toMatchObject({ email: 1, whatsapp: 2 });
    await expect(upcomingReservations(B.ctx, est, "2026-12-14")).rejects.toThrow();
  });
});

describe("WhatsApp", () => {
  it("numéro « Écrire sur WhatsApp » : enregistré, montré sur la page de réservation ; numéro invalide refusé", async () => {
    await expect(saveContactPhone(A.ctx, est, "123")).rejects.toThrow();
    await saveContactPhone(A.ctx, est, "06 12 34 56 78");
    expect(await publicBookingPage(token, T0)).toMatchObject({ whatsapp: "33612345678" });
    await expect(saveContactPhone({ ...A.ctx, role: "chef" }, est, "0612345678")).rejects.toThrow(PermissionDeniedError);
    await expect(saveContactPhone(B.ctx, est, "0612345678")).rejects.toThrow();
  });

  it("connexion vérifiée chez Meta (jeton chiffré, jamais relu en clair) ; mauvais jeton refusé", async () => {
    await expect(connectCloud(A.ctx, est, { wabaId: "111222333", phoneNumberId: "444555666", token: "mauvais" }, db, wa)).rejects.toThrow();
    await connectCloud(A.ctx, est, { wabaId: "111222333", phoneNumberId: "444555666", token: WA_TOKEN }, db, wa);
    const [s] = await db.select().from(schema.whatsappSettings).where(eq(schema.whatsappSettings.establishmentId, est));
    expect(s!.tokenEnc).toBeTruthy();
    expect(s!.tokenEnc).not.toContain(WA_TOKEN);
    const w = await getWhatsapp(A.ctx, est);
    expect(w).toMatchObject({ connected: true, cap: 500, used: 0, audience: 2 });
    expect(JSON.stringify(w)).not.toContain(WA_TOKEN);
  });

  it("annonce : modèle non validé refusé, parties vides refusées ; plafond respecté ; prénom de chaque client ; envoi", async () => {
    await expect(queueAnnouncement(A.ctx, est, { template: "en_revue", language: "fr", values: [] }, db, wa)).rejects.toThrow(/pas encore validé/);
    await expect(queueAnnouncement(A.ctx, est, { template: "soiree_jazz", language: "fr", values: ["{prenom}", " "] }, db, wa)).rejects.toThrow(/Remplissez/);
    await saveMonthlyCap(A.ctx, est, 1);
    const q = await queueAnnouncement(A.ctx, est, { template: "soiree_jazz", language: "fr", values: ["{prenom}", "vendredi 19"] }, db, wa);
    expect(q).toMatchObject({ queued: 1, skipped: 1 });
    await expect(queueAnnouncement(A.ctx, est, { template: "soiree_jazz", language: "fr", values: ["{prenom}", "samedi"] }, db, wa)).rejects.toThrow(/Plafond/);
    await saveMonthlyCap(A.ctx, est, 500);
    const q2 = await queueAnnouncement(A.ctx, est, { template: "soiree_jazz", language: "fr", values: ["{prenom}", "samedi"] }, db, wa);
    expect(q2.queued).toBe(2);
    expect(await deliverWhatsappPending({ organizationId: B.ctx.organizationId }, db, wa, T0)).toEqual({ sent: 0, failed: 0 });
    expect(await deliverWhatsappPending({ organizationId: A.ctx.organizationId }, db, wa, T0)).toEqual({ sent: 3, failed: 0 });
    expect(new Set(sent.map((s) => s.to))).toEqual(new Set(["33622222222", "33633333333"]));
    const params = JSON.stringify(sent.map((s) => s.body));
    expect(params).toContain("Léa");
    expect(params).toContain("Paul");
    expect((await getWhatsapp(A.ctx, est)).used).toBe(3);
  });

  it("erreur passagère : le message reste en file ; numéro refusé : échec ; déconnexion annule la file", async () => {
    await queueAnnouncement(A.ctx, est, { template: "soiree_jazz", language: "fr", values: ["{prenom}", "dimanche"] }, db, wa);
    waFail = 429;
    expect(await deliverWhatsappPending({ organizationId: A.ctx.organizationId }, db, wa, T0)).toEqual({ sent: 0, failed: 0 });
    const pending = await db.select().from(schema.whatsappSends).where(eq(schema.whatsappSends.status, "en_attente"));
    expect(pending).toHaveLength(2);
    waFail = 400;
    expect((await deliverWhatsappPending({ organizationId: A.ctx.organizationId }, db, wa, T0)).failed).toBe(2);
    waFail = null;
    await queueAnnouncement(A.ctx, est, { template: "soiree_jazz", language: "fr", values: ["{prenom}", "lundi"] }, db, wa);
    await disconnectCloud(A.ctx, est);
    const left = await db.select().from(schema.whatsappSends).where(eq(schema.whatsappSends.status, "en_attente"));
    expect(left).toHaveLength(0);
    expect(await getWhatsapp(A.ctx, est)).toMatchObject({ connected: false });
    const actions = (await db.select({ a: schema.auditLog.action }).from(schema.auditLog).where(eq(schema.auditLog.organizationId, A.ctx.organizationId))).map((r) => r.a);
    expect(actions).toEqual(expect.arrayContaining(["whatsapp.contact", "whatsapp.connect", "whatsapp.cap", "whatsapp.announce", "whatsapp.disconnect"]));
    // Effacement du client : son numéro disparaît aussi des envois WhatsApp.
    const [lea] = await db.select().from(schema.customers).where(and(eq(schema.customers.organizationId, A.ctx.organizationId), eq(schema.customers.lastName, "Martin")));
    await anonymizeCustomer(A.ctx, lea!.id);
    const hers = await db.select().from(schema.whatsappSends).where(eq(schema.whatsappSends.customerId, lea!.id));
    expect(hers.length).toBeGreaterThan(0);
    expect(hers.every((x) => x.phone === "" && x.status !== "en_attente")).toBe(true);
  });
});
