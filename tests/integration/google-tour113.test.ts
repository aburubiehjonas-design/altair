import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { GoogleFetcher } from "@/lib/google/business";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { GOOGLE_ACCOUNT_PROVIDER, sealGoogleTokens } from "@/lib/services/account/google-account";
import { setEstablishmentLocation, syncGoogleReviews } from "@/lib/services/marketing/google-business";
import { makeTenant, resetTestDatabase } from "./helpers";

process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client.apps.googleusercontent.com";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-client-secret";
process.env.APP_URL = "https://altair.test";

/** Tour 113 : la fiche passe d'un compte Google personnel à un groupe d'établissements (C21-277). Faux Google. */
const IC = schema.integrationConnections,
  V = schema.reviews,
  G = schema.googlePosts,
  L = schema.googleListingPhotos;
const T0 = new Date("2026-12-10T09:00:00Z");
const later = (min: number) => new Date(T0.getTime() + min * 60_000);
const OLD = "accounts/1/locations/10",
  NEW = "accounts/2/locations/10";
/** Fiches montrées par chaque compte. */
let fiches: Record<string, string[]>;
let listed = 0;
const res = (status: number, body: unknown) => ({
  status,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});
const fake: GoogleFetcher = async (url) => {
  const { pathname } = new URL(url);
  if (pathname === "/v1/accounts") {
    listed++;
    return res(200, {
      accounts: [
        { name: "accounts/1", accountName: "Personnel" },
        { name: "accounts/2", accountName: "accounts/2" },
      ],
    });
  }
  const list = pathname.match(/^\/v1\/accounts\/(\d)\/locations$/)?.[1];
  if (list) return res(200, { locations: fiches[list]!.map((n) => ({ name: `locations/${n}`, title: `Fiche ${n}` })) });
  const m = pathname.match(/^\/v4\/accounts\/(\d)\/locations\/(\d+)\/reviews$/);
  if (m && fiches[m[1]!]!.includes(m[2]!))
    return res(200, {
      averageRating: 5,
      totalReviewCount: 1,
      reviews: [
        {
          name: `accounts/${m[1]}/locations/${m[2]}/reviews/r1`,
          reviewId: "r1",
          starRating: "FIVE",
          reviewer: { displayName: "Camille" },
          comment: "Très bon accueil",
          createTime: "2026-12-09T12:00:00Z",
          updateTime: "2026-12-09T12:00:00Z",
        },
      ],
    });
  return res(404, { error: { status: "NOT_FOUND" } });
};
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
const sync = (at: Date) => syncGoogleReviews(A.ctx, est, at, db, fake);
const choisir = (l: string) => setEstablishmentLocation(A.ctx, est, l, T0, db, fake);
const avis = () => db.select().from(V).where(eq(V.establishmentId, est));
const fiche = async () => {
  const [c] = await db
    .select()
    .from(IC)
    .where(and(eq(IC.establishmentId, est), eq(IC.provider, "google_business")));
  return { lastError: c!.lastError, ...(c!.publicConfig as Record<string, unknown>) };
};

beforeEach(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  fiches = { "1": ["10", "11"], "2": [] };
  await resetTestDatabase();
  A = await makeTenant("Compte changé", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Compte changé SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot", city: "Lyon" })).id;
  await db.insert(IC).values({
    organizationId: A.org.id,
    establishmentId: null,
    provider: GOOGLE_ACCOUNT_PROVIDER,
    status: "connected",
    secretEnc: sealGoogleTokens({ accessToken: "x", refreshToken: "y", expiresAt: "2039-01-01T00:00:00Z" }),
    publicConfig: { connectedBy: A.userId, connectedAt: "2026-11-01T00:00:00Z", businessProfile: true, scopes: [] },
  });
  await choisir(OLD);
  await sync(T0);
  await db.update(V).set({ internalNote: "Cliente du jeudi" }).where(eq(V.establishmentId, est));
  await db.insert(G).values({
    organizationId: A.org.id,
    establishmentId: est,
    source: "manuel",
    summary: "Bonjour",
    generator: "humain",
    publicToken: "t113",
    status: "publie",
    googleName: `${OLD}/localPosts/p1`,
    scheduledFor: T0,
  });
  await db.insert(G).values({
    organizationId: A.org.id,
    establishmentId: est,
    source: "manuel",
    summary: "Demain",
    generator: "humain",
    publicToken: "t113b",
    status: "planifie",
    scheduledFor: later(1440),
  });
  const [m] = await db
    .insert(schema.mediaAssets)
    .values({
      organizationId: A.org.id,
      establishmentId: est,
      title: "Salle",
      mime: "image/jpeg",
      data: Buffer.from("abc"),
      size: 3,
      sha256: "a".repeat(64),
      createdBy: A.userId,
    })
    .returning({ id: schema.mediaAssets.id });
  await db.insert(L).values({
    organizationId: A.org.id,
    establishmentId: est,
    mediaId: m!.id,
    locationName: OLD,
    category: "INTERIOR",
    status: "envoyee",
    googleName: `${OLD}/media/m1`,
  });
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});

const toutSuit = async () => {
  expect(await avis()).toMatchObject([{ internalNote: "Cliente du jeudi", externalName: `${NEW}/reviews/r1` }]);
  const posts = await db.select().from(G).where(eq(G.establishmentId, est));
  expect(posts.map((p) => [p.status, p.googleName]).sort()).toEqual([
    ["planifie", null],
    ["publie", `${NEW}/localPosts/p1`],
  ]);
  expect(await db.select().from(L)).toMatchObject([{ locationName: NEW, googleName: `${NEW}/media/m1` }]);
};

describe("Tour 113 : fiche passée sous un autre compte Google", () => {
  it("retrouvée toute seule à la lecture : avis, note interne, actualités et photos restent", async () => {
    fiches = { "1": ["11"], "2": ["10"] };
    expect(await sync(later(5))).toMatchObject({ error: null, added: 0 });
    expect(await fiche()).toMatchObject({ locationName: NEW, accountName: "accounts/2", lastError: null });
    await toutSuit();
  });

  it("choisie à la main sous le nouveau compte : rien n'est effacé non plus", async () => {
    fiches = { "1": ["11"], "2": ["10"] };
    await choisir(NEW);
    await toutSuit();
    expect(await sync(later(5))).toMatchObject({ error: null, added: 0 });
    expect(await avis()).toHaveLength(1);
  });

  it("fiche vraiment introuvable : l'erreur est dite, la recherche n'est refaite qu'une heure après", async () => {
    fiches = { "1": ["11"], "2": [] };
    listed = 0;
    expect((await sync(later(5))).error).toBeTruthy();
    expect((await sync(later(10))).error).toBeTruthy();
    expect(listed).toBe(1);
    expect(await fiche()).toMatchObject({ locationName: OLD });
    expect((await fiche()).lastError).toBeTruthy();
    fiches = { "1": ["11"], "2": ["10"] };
    expect(await sync(later(70))).toMatchObject({ error: null });
    await toutSuit();
  });

  it("une autre fiche choisie repart bien de zéro", async () => {
    await choisir("accounts/1/locations/11");
    expect(await avis()).toHaveLength(0);
  });
});
