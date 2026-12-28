import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import type { GoogleFetcher } from "@/lib/google/business";
import { AUTOPUBLISH_CONFIRMATION, passClock } from "@/lib/google/publishing";
import { GOOGLE_ACCOUNT_PROVIDER, sealGoogleTokens } from "@/lib/services/account/google-account";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { runGoogleReviews } from "@/lib/services/marketing/google-business";
import { publishDueGooglePosts } from "@/lib/services/marketing/google-posts-envoi";
import { saveAutopublish } from "@/lib/services/marketing/review-autopublish";
import { makeTenant, resetTestDatabase } from "./helpers";

process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client.apps.googleusercontent.com";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-client-secret";
process.env.APP_URL = "https://altair.test";

/** Tour 108 : Google très lent, la passe commencée à 21 h 50 dure après 22 h (C21-273). Faux Google, horloge avancée. */
const SOIR = new Date("2026-12-02T20:50:00Z"); // 21 h 50 à Paris
const HIER = new Date("2026-12-01T09:00:00Z");
let avance = 0,
  lenteur = 0,
  envois: string[] = [];
const vraie = Date.now;
const google: GoogleFetcher = async (url, init) => {
  avance += lenteur;
  const c = new URL(url).pathname;
  const res = (b: unknown) => ({ status: 200, headers: { get: () => null }, text: async () => JSON.stringify(b) });
  const avis = {
    name: `${c.slice(4)}/r1`,
    reviewId: "r1",
    starRating: "FIVE",
    reviewer: { displayName: "Client" },
    comment: "Très bon accueil, la blanquette est un régal !",
    createTime: HIER.toISOString(),
    updateTime: HIER.toISOString(),
  };
  if (init.method === "GET" && c.endsWith("/reviews"))
    return res({ reviews: [avis], totalReviewCount: 1, averageRating: 5 });
  if (init.method === "GET" && /\/reviews\/r1$/.test(c)) return res({ ...avis, name: c.slice(4) });
  if (init.method === "GET") return res({});
  envois.push(c);
  return c.endsWith("/reply")
    ? res({ comment: JSON.parse(init.body!).comment, updateTime: SOIR.toISOString() })
    : res({ name: `${c}/p${envois.length}`, state: "LIVE" });
};

async function restaurant(n: number) {
  const A = await makeTenant(`Lent ${n}`, "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: `Lent ${n} SAS` });
  const est = (await createEstablishment(A.ctx, { companyId: co.id, name: `Bistrot ${n}`, city: "Lyon" })).id;
  const cle = { organizationId: A.org.id, status: "connected" as const };
  await db.insert(schema.integrationConnections).values([
    {
      ...cle,
      provider: GOOGLE_ACCOUNT_PROVIDER,
      secretEnc: sealGoogleTokens({ accessToken: "x", refreshToken: "y", expiresAt: "2039-01-01T00:00:00Z" }),
      publicConfig: {
        connectedBy: A.userId,
        connectedAt: "2026-11-01T00:00:00Z",
        businessProfile: true,
        scopes: ["https://www.googleapis.com/auth/business.manage"],
      },
    },
    {
      ...cle,
      establishmentId: est,
      provider: "google_business",
      publicConfig: { accountName: "accounts/1", locationName: `accounts/1/locations/${n}`, title: `Bistrot ${n}` },
    },
  ]);
  return { A, est };
}

beforeEach(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  await resetTestDatabase();
  avance = lenteur = 0;
  envois = [];
  vi.spyOn(Date, "now").mockImplementation(() => vraie() + avance);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
afterAll(() => pool.end());

describe("Tour 108 : rien ne part la nuit quand Google est lent", () => {
  it("l'heure d'une passe avance avec elle, à la minute près", () => {
    const heure = passClock(SOIR);
    expect(heure()).toEqual(SOIR);
    avance = 15 * 60_000;
    expect(heure().getTime() - SOIR.getTime()).toBeGreaterThanOrEqual(15 * 60_000);
  });

  it("actualités : celles qui restent après 22 h attendent le lendemain", async () => {
    const { A, est } = await restaurant(10);
    const at = new Date("2026-12-02T20:30:00Z");
    await db.insert(schema.googlePosts).values(
      [1, 2, 3].map((i) => ({
        organizationId: A.org.id,
        establishmentId: est,
        source: "manuel",
        generator: "humain",
        summary: `Actualité numéro ${i} de la semaine`,
        publicToken: `lent-${i}`,
        status: "planifie",
        scheduledFor: at,
        nextAttemptAt: at,
        createdBy: A.userId,
        approvedBy: A.userId,
        approvedAt: at,
      })),
    );
    lenteur = 6 * 60_000;
    const r = await publishDueGooglePosts(SOIR, null, db, google);
    expect(envois).toHaveLength(2); // 21 h 50 et 21 h 56, puis il est 22 h 02
    expect(r).toMatchObject({ published: 2, outsideHours: true });
    lenteur = 0;
    avance = 0;
    expect(await publishDueGooglePosts(new Date("2026-12-03T07:05:00Z"), null, db, google)).toMatchObject({
      published: 1,
    });
  });

  it("réponses aux avis : le restaurant lu après 22 h attend le lendemain", async () => {
    for (const n of [1, 2]) {
      const { A, est } = await restaurant(n);
      const niveaux = Object.fromEntries(
        [1, 2, 3, 4, 5].map((x) => [String(x), { enabled: x === 5, delayMinutes: 5 }]),
      );
      await saveAutopublish(A.ctx, est, { levels: niveaux, confirmation: AUTOPUBLISH_CONFIRMATION } as never, HIER);
    }
    await runGoogleReviews(new Date("2026-12-02T20:40:00Z"), db, google);
    expect(envois).toHaveLength(0); // réponses programmées cinq minutes plus tard
    lenteur = 4 * 60_000;
    await runGoogleReviews(SOIR, db, google);
    expect(envois).toHaveLength(1);
    lenteur = avance = 0;
    await runGoogleReviews(new Date("2026-12-03T07:05:00Z"), db, google);
    expect(envois).toHaveLength(2);
  });
});
