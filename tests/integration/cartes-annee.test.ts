/**
 * Cartes de l'année (v0.404) : dates des cartes, carte du jour sur le lien permanent, historique des prix, menu envoyé à
 * la fiche Google (interrupteur, renvoi seulement si la carte change). Google n'est JAMAIS appelé : faux Google injecté.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import type { GoogleFetcher } from "@/lib/google/business";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { beginGoogleConnect, finishGoogleConnect, type HttpFetcher } from "@/lib/services/google-account";
import { setEstablishmentLocation } from "@/lib/services/google-business";
import {
  MenuCardError, duplicateMenuCard, getMenuCard, menuLink, menuLinkQrSheet, publicMenuCard, saveMenuCard, setMenuCardSchedule, todayCardUnchecked, uploadMenuCard,
} from "@/lib/services/menu-cards";
import { getMenuGoogle, runMenuGoogleSync, setMenuGoogleAuto } from "@/lib/services/menu-google";
import { makeTenant, resetTestDatabase } from "./helpers";

process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client.apps.googleusercontent.com";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-client-secret";
process.env.APP_URL = "https://altair.test";

const SCOPE = "https://www.googleapis.com/auth/business.manage";
const ACCESS = "ya29.access-token-SECRET";
const menus: { path: string; body: { menus: { sections: { items: unknown[] }[] }[] } }[] = [];
let canMenus = true;
const res = (status: number, body: unknown): Awaited<ReturnType<GoogleFetcher>> => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const fake: GoogleFetcher = async (url, init) => {
  const u = new URL(url);
  if (u.host === "oauth2.googleapis.com" && u.pathname === "/token")
    return res(200, { access_token: ACCESS, expires_in: 3600, refresh_token: "1//refresh-SECRET", scope: `openid email profile ${SCOPE}` });
  if (init.headers.Authorization !== `Bearer ${ACCESS}`) return res(401, {});
  if (u.host === "openidconnect.googleapis.com") return res(200, { email: "fiche@gmail.com", email_verified: true, name: "Fiche" });
  if (u.pathname === "/v1/accounts") return res(200, { accounts: [{ name: "accounts/1" }] });
  if (u.pathname === "/v1/accounts/1/locations") return res(200, { locations: [{ name: "locations/10", title: "Le Bistrot" }] });
  if (u.pathname === "/v1/locations/10" && u.searchParams.get("readMask") === "metadata") return res(200, { metadata: { canHaveFoodMenus: canMenus } });
  if (u.pathname === "/v1/locations/10") return res(200, { title: "Le Bistrot" });
  if (u.pathname === "/v4/accounts/1/locations/10/foodMenus" && init.method === "PATCH") {
    menus.push({ path: u.pathname, body: JSON.parse(init.body!) });
    return res(200, JSON.parse(init.body!));
  }
  return res(404, {});
};
const http: HttpFetcher = async (url, init) => {
  const r = await fake(url, { method: (init?.method ?? "GET") as "GET" | "POST", headers: init?.headers ?? {}, body: init?.body });
  return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => JSON.parse(await r.text()) as unknown };
};

// Carte fictive fabriquée ici.
async function sampleCard(): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  const p = d.addPage([595, 842]);
  const bold = await d.embedFont(StandardFonts.HelveticaBold), reg = await d.embedFont(StandardFonts.Helvetica);
  p.drawText("ENTRÉES", { x: 70, y: 740, size: 18, font: bold, color: rgb(0, 0, 0) });
  const rows = [["Velouté de potimarron", "9,50 €"], ["Terrine maison", "10 €"]];
  rows.forEach(([n, pr], i) => {
    p.drawText(n!, { x: 70, y: 700 - i * 28, size: 13, font: reg, color: rgb(0, 0, 0) });
    p.drawText(pr!, { x: 520 - reg.widthOfTextAtSize(pr!, 13), y: 700 - i * 28, size: 13, font: reg, color: rgb(0, 0, 0) });
  });
  return d.save();
}

const T0 = new Date("2026-12-10T16:00:00Z");
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>, est: string, base: string, valentin: string;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });

beforeAll(async () => {
  vi.stubGlobal("fetch", () => { throw new Error("Appel réseau réel interdit dans les tests"); });
  await resetTestDatabase();
  A = await makeTenant("CartesAnnee");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Cartes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  base = await uploadMenuCard(A.ctx, { establishmentId: est, fileName: "carte.pdf", bytes: await sampleCard(), title: "Carte" });
  valentin = await duplicateMenuCard(A.ctx, base, { title: "Saint-Valentin" });
});
afterAll(async () => { vi.unstubAllGlobals(); await pool.end(); });

describe("cartes de l'année", () => {
  it("dates : raccourci, dates tapées, effacées ; droits et contrôle", async () => {
    expect(await setMenuCardSchedule(A.ctx, valentin, { preset: "saint-valentin" })).toMatchObject({ yearly: true });
    expect(await setMenuCardSchedule(A.ctx, valentin, { from: "2027-02-12", to: "2027-02-15", yearly: true })).toEqual({ from: "2027-02-12", to: "2027-02-15", yearly: true });
    await expect(setMenuCardSchedule(A.ctx, valentin, { from: "2027-02-15", to: "2027-02-12", yearly: false })).rejects.toThrow(MenuCardError);
    await expect(setMenuCardSchedule(as("viewer"), valentin, { preset: "ete" })).rejects.toThrow(PermissionDeniedError);
    await expect(setMenuCardSchedule(B.ctx, valentin, { preset: "ete" })).rejects.toThrow();
    expect((await getMenuCard(A.ctx, valentin)).schedule).toEqual({ from: "2027-02-12", to: "2027-02-15", yearly: true });
    const audit = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "menu_card.schedule")));
    expect(audit.length).toBe(2);
  });

  it("lien permanent : carte du jour selon les dates, QR des tables, autre organisation refusée", async () => {
    expect((await menuLink(A.ctx, est)).token).toBeNull();
    const l = await menuLink(A.ctx, est, { create: true });
    expect(l.url).toMatch(/^https?:\/\/.+\/carte\/[A-Za-z0-9_-]{20,40}$/);
    expect((await menuLink(A.ctx, est, { create: true })).token).toBe(l.token);
    expect((await todayCardUnchecked(A.ctx.organizationId, est, new Date("2027-02-14T12:00:00Z")))?.id).toBe(valentin);
    expect((await todayCardUnchecked(A.ctx.organizationId, est, new Date("2027-05-14T12:00:00Z")))?.id).toBe(base);
    // Un événement du calendrier marketing avec une carte passe avant les dates.
    await db.insert(schema.marketingEvents).values({ organizationId: A.ctx.organizationId, establishmentId: est, kind: "soiree", title: "Soirée", eventDate: "2027-05-14", menuCardId: valentin, createdBy: A.ctx.userId });
    expect((await todayCardUnchecked(A.ctx.organizationId, est, new Date("2027-05-14T12:00:00Z")))?.id).toBe(valentin);
    expect((await todayCardUnchecked(A.ctx.organizationId, est, new Date("2027-05-15T12:00:00Z")))?.id).toBe(base);
    const pub = await publicMenuCard(l.token!);
    expect(pub?.id).toBe(base); // aujourd'hui (décembre) : la carte sans dates
    expect(Buffer.from((await menuLinkQrSheet(A.ctx, est)).subarray(0, 5)).toString()).toBe("%PDF-");
    await expect(menuLink(B.ctx, est)).rejects.toThrow();
    await expect(menuLink(as("viewer"), est, { create: true })).rejects.toThrow(PermissionDeniedError);
  });

  it("historique des prix : gardé à l'enregistrement, avec le nom du plat", async () => {
    const c = await getMenuCard(A.ctx, base);
    const price = c.items.find((i) => i.text === "10 €")!;
    await saveMenuCard(A.ctx, base, { edits: { [price.id]: "11 €" } });
    const after = await getMenuCard(A.ctx, base);
    expect(after.priceHistory[0]!.changes).toEqual([{ name: "Terrine maison", from: "10 €", to: "11 €" }]);
    await saveMenuCard(A.ctx, base, { edits: { [price.id]: "11 €" } });
    expect((await getMenuCard(A.ctx, base)).priceHistory).toHaveLength(1);
  });

  it("sur Google : refusé sans fiche reliée, puis envoyé à l'activation et seulement quand la carte change", async () => {
    await expect(setMenuGoogleAuto(A.ctx, est, true, db, fake)).rejects.toThrow(/Reliez/);
    const { url, cookie } = beginGoogleConnect(A.ctx, T0);
    await finishGoogleConnect(A.ctx, { code: "code-ok", state: new URL(url).searchParams.get("state") }, cookie, db, http, T0);
    await setEstablishmentLocation(A.ctx, est, "accounts/1/locations/10", T0, db, fake);
    expect((await getMenuGoogle(A.ctx, est)).linked).toBe(true);

    const st = await setMenuGoogleAuto(A.ctx, est, true, db, fake);
    expect(st).toMatchObject({ auto: true, error: null, dishes: 2, cardTitle: "Carte" });
    expect(menus).toHaveLength(1);
    expect(menus[0]!.body.menus[0]!.sections[0]!.items).toHaveLength(2);

    await runMenuGoogleSync(new Date(), db, fake);
    expect(menus).toHaveLength(1); // rien n'a changé : pas de renvoi

    const c = await getMenuCard(A.ctx, base);
    const price = c.items.find((i) => i.text === "9,50 €")!;
    await saveMenuCard(A.ctx, base, { edits: { ...c.edits, [price.id]: "10,50 €" } });
    expect(await runMenuGoogleSync(new Date(), db, fake)).toMatchObject({ sent: 1 });
    expect(menus).toHaveLength(2);
    // Saint-Valentin : autre carte du jour → renvoyée toute seule.
    expect(await runMenuGoogleSync(new Date("2027-02-14T12:00:00Z"), db, fake)).toMatchObject({ sent: 1 });
    expect(menus).toHaveLength(3);

    canMenus = false;
    await saveMenuCard(A.ctx, base, { edits: {} });
    expect(await runMenuGoogleSync(new Date(), db, fake)).toMatchObject({ failed: 1 });
    expect((await getMenuGoogle(A.ctx, est)).error).toMatch(/n'accepte pas de menu/);
    expect(menus).toHaveLength(3);

    await setMenuGoogleAuto(A.ctx, est, false, db, fake);
    expect((await getMenuGoogle(A.ctx, est)).auto).toBe(false);
    await expect(setMenuGoogleAuto(as("viewer"), est, true, db, fake)).rejects.toThrow(PermissionDeniedError);
    const audit = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "google.menu_update")));
    expect(audit.length).toBe(3);
  });
});
