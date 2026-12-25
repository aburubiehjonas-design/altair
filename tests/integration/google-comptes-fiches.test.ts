/**
 * Google, tour 6 : plusieurs comptes Google (personnel et groupe) derrière la même connexion, rapport du mois envoyé avant que
 * Google ait compté les derniers jours. Google n'est JAMAIS appelé : faux Google injecté.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { GoogleFetcher } from "@/lib/google/business";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { GOOGLE_ACCOUNT_PROVIDER, sealGoogleTokens } from "@/lib/services/account/google-account";
import { listGoogleLocations, setEstablishmentLocation } from "@/lib/services/marketing/google-business";
import { marketingMonthlyReport } from "@/lib/services/marketing/monthly-report";
import { makeTenant, resetTestDatabase } from "./helpers";

process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client.apps.googleusercontent.com";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-client-secret";
process.env.APP_URL = "https://altair.test";

const IC = schema.integrationConnections;
const NOW = new Date("2026-12-01T09:00:00Z");
let refused: string[] = [];
const res = (status: number, body: unknown) => ({
  status,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});
/** Compte 1 (personnel) : fiches 10 et 11. Compte 2 (groupe) : fiches 10 (la même) et 12. */
const fake: GoogleFetcher = async (url) => {
  const { pathname } = new URL(url);
  if (pathname === "/v1/accounts")
    return res(200, {
      accounts: [
        { name: "accounts/1", accountName: "Personnel" },
        { name: "accounts/2", accountName: "Groupe" },
      ],
    });
  const account = pathname.match(/^\/v1\/accounts\/(\d)\/locations$/)?.[1];
  if (!account || refused.includes(account)) return res(403, { error: { status: "PERMISSION_DENIED" } });
  return res(200, {
    locations: (account === "1" ? ["10", "11"] : ["10", "12"]).map((n) => ({
      name: `locations/${n}`,
      title: `Fiche ${n}`,
    })),
  });
};
let A: Awaited<ReturnType<typeof makeTenant>>, bistrot: string, brasserie: string;
const names = async (skipped?: string[]) =>
  (await listGoogleLocations(A.ctx, NOW, db, fake, skipped)).map((l) => l.locationName).sort();

beforeEach(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  refused = [];
  await resetTestDatabase();
  A = await makeTenant("Comptes", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Comptes SAS" });
  bistrot = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot", city: "Lyon" })).id;
  brasserie = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Brasserie", city: "Lyon" })).id;
  await db.insert(IC).values({
    organizationId: A.ctx.organizationId,
    establishmentId: null,
    provider: GOOGLE_ACCOUNT_PROVIDER,
    status: "connected",
    secretEnc: sealGoogleTokens({ accessToken: "ya29.x", refreshToken: "1//r", expiresAt: "2030-01-01T00:00:00Z" }),
    publicConfig: { connectedBy: A.ctx.userId, account: "resto@exemple.fr", businessProfile: true, scopes: [] },
  });
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});

describe("plusieurs comptes Google", () => {
  it("une fiche vue par deux comptes n'apparaît qu'une fois, sous le nom déjà relié", async () => {
    expect(await names()).toEqual(["accounts/1/locations/10", "accounts/1/locations/11", "accounts/2/locations/12"]);
    await db.insert(IC).values({
      organizationId: A.ctx.organizationId,
      establishmentId: bistrot,
      provider: "google_business",
      status: "connected",
      publicConfig: { accountName: "accounts/2", locationName: "accounts/2/locations/10", title: "Fiche 10" },
    });
    expect(await names()).toContain("accounts/2/locations/10");
    expect(await names()).not.toContain("accounts/1/locations/10");
    // La même fiche, demandée sous l'autre compte, ne peut pas servir à un second établissement.
    await expect(setEstablishmentLocation(A.ctx, brasserie, "accounts/1/locations/10", NOW, db, fake)).rejects.toThrow(
      /déjà relié/,
    );
    await setEstablishmentLocation(A.ctx, brasserie, "accounts/2/locations/12", NOW, db, fake);
  });
  it("même fiche choisie à nouveau : note et chiffres restent ; une autre fiche repart de zéro", async () => {
    const choose = (l: string) => setEstablishmentLocation(A.ctx, bistrot, l, NOW, db, fake);
    const cfg = async () => (await db.select().from(IC).where(eq(IC.establishmentId, bistrot)))[0]!;
    const rating = { average: 4.5, total: 12, at: NOW.toISOString() };
    await choose("accounts/1/locations/10");
    const c = await cfg();
    await db
      .update(IC)
      .set({ publicConfig: { ...(c.publicConfig as object), rating, backfillDone: true }, lastSyncAt: NOW })
      .where(eq(IC.id, c.id));
    await choose("accounts/1/locations/10");
    expect(await cfg()).toMatchObject({ lastSyncAt: null, publicConfig: { rating, backfillDone: true } });
    await choose("accounts/1/locations/11");
    expect((await cfg()).publicConfig).not.toHaveProperty("rating");
  });
  it("deux établissements reliés à la même fiche au même moment : un seul l'obtient", async () => {
    const r = await Promise.allSettled(
      [bistrot, brasserie].map((e) => setEstablishmentLocation(A.ctx, e, "accounts/1/locations/10", NOW, db, fake)),
    );
    expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
  });
  it("un compte refusé ne cache pas les fiches de l'autre et il est nommé ; tous refusés : erreur", async () => {
    refused = ["2"];
    const skipped: string[] = [];
    expect(await names(skipped)).toEqual(["accounts/1/locations/10", "accounts/1/locations/11"]);
    expect(skipped).toEqual(["Groupe"]);
    refused = ["1", "2"];
    await expect(names()).rejects.toThrow();
  });
});

describe("rapport du mois", () => {
  const totals = { maps: 5, search: 5, views: 10, calls: 1, directions: 1, website: 1, bookings: 0, interactions: 3 };
  const insights = (through: string) => ({
    fetchedAt: "2026-12-01T05:00:00Z",
    through,
    last28: totals,
    prev28: totals,
    months: [{ month: "2026-11", ...totals }],
    keywords: [],
    keywordsMonth: null,
    info: null,
  });
  it("dit jusqu'à quel jour Google a compté, seulement quand le mois n'est pas complet", async () => {
    const set = (through: string) =>
      db
        .update(IC)
        .set({
          publicConfig: {
            accountName: "accounts/1",
            locationName: "accounts/1/locations/10",
            insights: insights(through),
          },
        })
        .where(and(eq(IC.establishmentId, bistrot), eq(IC.provider, "google_business")));
    await db.insert(IC).values({
      organizationId: A.ctx.organizationId,
      establishmentId: bistrot,
      provider: "google_business",
      status: "connected",
      publicConfig: {},
    });
    await set("2026-11-28");
    expect((await marketingMonthlyReport(A.ctx, bistrot, "2026-11")).fiche).toMatchObject({ until: "2026-11-28" });
    await set("2026-11-30");
    expect((await marketingMonthlyReport(A.ctx, bistrot, "2026-11")).fiche).toMatchObject({ views: 10, until: null });
  });
});
