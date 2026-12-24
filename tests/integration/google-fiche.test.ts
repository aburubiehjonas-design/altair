/**
 * Ma fiche Google (v0.293) : sans accès Google, chiffres de la fiche « Donnée manquante » (jamais 0) mais avis du mois et
 * compteur calculés depuis les avis enregistrés ; avec un instantané, chiffres et tendance ; note de Google prioritaire quand
 * ALTAIR n'a pas lu tous les avis ; autre organisation refusée. Aucun appel réseau.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { getGoogleFiche, googleReadingProblems } from "@/lib/services/marketing/google-fiche";
import { GOOGLE_ACCOUNT_PROVIDER, sealGoogleTokens } from "@/lib/services/account/google-account";
import type { GoogleInsights } from "@/lib/google/insights";
import { makeTenant, resetTestDatabase } from "./helpers";

process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client.apps.googleusercontent.com";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-client-secret";
process.env.APP_URL = "https://altair.test";

const TODAY = "2026-12-08";
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>, est: string;
const totals = (k: number) => ({
  maps: 100 * k,
  search: 50 * k,
  calls: 4 * k,
  directions: 6 * k,
  website: 3 * k,
  bookings: k,
  menu: 0,
  interactions: 14 * k,
  views: 150 * k,
});

beforeAll(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  await resetTestDatabase();
  A = await makeTenant("Fiche");
  B = await makeTenant("Autre");
  est = (
    await createEstablishment(A.ctx, {
      companyId: (await createCompany(A.ctx, { legalName: "Fiche SAS" })).id,
      name: "Le Patio",
    })
  ).id;
  const rows: [string, number, boolean][] = [
    ["2026-12-01", 5, true],
    ["2026-12-03", 5, false],
    ["2026-12-07", 1, false], // ce mois : 3
    ["2026-11-02", 5, true],
    ["2026-11-05", 4, true],
    ["2026-11-20", 5, false],
    ["2026-11-28", 3, true], // mois dernier : 4 (2 avant le 8)
    ["2026-06-10", 4, true],
  ];
  await db.insert(schema.reviews).values(
    rows.map(([d, r, replied], i) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      source: "google",
      reviewedOn: d,
      rating: r,
      fingerprint: `f-${i}`,
      createdBy: A.userId,
      ...(replied ? { replyText: "Merci !", repliedAt: new Date(`${d}T12:00:00Z`) } : {}),
    })),
  );
  // Un avis TheFork n'entre pas dans les chiffres Google.
  await db.insert(schema.reviews).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    source: "thefork",
    reviewedOn: "2026-12-02",
    rating: 1,
    fingerprint: "tf",
    createdBy: A.userId,
  });
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});

describe("Ma fiche Google", () => {
  it("sans compte Google : chiffres de la fiche manquants, avis calculés depuis ALTAIR", async () => {
    const f = await getGoogleFiche(A.ctx, est, TODAY, db);
    expect(f.connected).toBe(false);
    expect(f.kpis).toHaveLength(6);
    for (const k of f.kpis) {
      expect(k.figure.value).toBeNull();
      expect(k.figure.status).toBe("missing");
      expect(k.figure.warnings[0]).toMatch(/non relié/);
    }
    expect(f.month).toMatchObject({ current: 3, previous: 4, previousSameDay: 2, ahead: 1 });
    expect(f.monthFigure.value).toBe("3");
    expect(f.rating).toMatchObject({ source: "altair", total: 8 });
    expect(f.rating!.average).toBeCloseTo(32 / 8);
    expect(f.counter).toMatchObject({ shown: 4, next: 4.1 });
    expect(f.stars.find((s) => s.stars === 5)!.count).toBe(4);
    expect(f.completeness.pct).toBeNull();
    expect(f.responseRate.value).toBe("57.1"); // 4 réponses sur 7 avis des 90 derniers jours
  });

  it("avec un instantané Google : chiffres, tendance, note de Google, fiche complète", async () => {
    const insights: GoogleInsights = {
      fetchedAt: "2026-12-08T07:00:00.000Z",
      last28: totals(2),
      prev28: totals(1),
      months: [
        { month: "2026-11", ...totals(4) },
        { month: "2026-12", ...totals(1) },
      ],
      keywords: [{ keyword: "brunch lyon", count: 30, below: null }],
      keywordsMonth: "2026-11",
      info: {
        title: "Le Patio",
        phone: "04 78 00 00 00",
        website: null,
        address: "1 rue X, 69001 Lyon",
        categories: ["Restaurant"],
        description: "Cuisine maison",
        hours: "Tous les jours, 12 h – 22 h",
        openStatus: "OPEN",
        hasSpecialHours: false,
      },
    };
    await db.insert(schema.integrationConnections).values([
      {
        organizationId: A.ctx.organizationId,
        establishmentId: null,
        provider: GOOGLE_ACCOUNT_PROVIDER,
        status: "connected",
        secretEnc: sealGoogleTokens({ accessToken: "a", refreshToken: "r", expiresAt: "2030-01-01T00:00:00Z" }),
        publicConfig: { connectedBy: A.userId, businessProfile: true },
      },
      {
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        provider: "google_business",
        status: "connected",
        publicConfig: {
          accountName: "accounts/1",
          locationName: "accounts/1/locations/10",
          title: "Le Patio",
          insights,
          rating: { average: 4.32, total: 120, at: "2026-12-08T07:00:00.000Z" },
        },
      },
    ]);
    const f = await getGoogleFiche(A.ctx, est, TODAY, db);
    expect(f.connected).toBe(true);
    const views = f.kpis.find((k) => k.figure.key === "google.fiche.views")!;
    expect(views.figure.value).toBe("300");
    expect(views.trend).toBe(100);
    expect(views.figure.sources[0]).toMatch(/Performance/);
    expect(f.months).toHaveLength(2);
    expect(f.keywords[0]!.keyword).toBe("brunch lyon");
    expect(f.rating).toMatchObject({ source: "google", total: 120, average: 4.32 });
    expect(f.counter).toMatchObject({ shown: 4.3, next: 4.4 });
    expect(f.counter!.atMonthStart).not.toBeNull();
    expect(f.completeness.pct).toBe(50); // description, horaires, téléphone sur 6
    expect(f.completeness.todo.map((t) => t.label)).toContain("Lien vers le site");
  });

  it("chiffres qui ne se relèvent plus : la raison est dite après un jour, les chiffres restent", async () => {
    const C = schema.integrationConnections;
    const where = eq(C.establishmentId, est);
    const [c] = await db.select().from(C).where(where);
    const at = (iso: string) => getGoogleFiche(A.ctx, est, TODAY, db, new Date(iso));
    expect((await at("2026-12-12T08:00:00Z")).staleReason).toBeNull();
    await db
      .update(C)
      .set({ publicConfig: { ...(c!.publicConfig as object), insightsError: "Google ne répond pas." } })
      .where(where);
    expect((await at("2026-12-08T09:00:00Z")).staleReason).toBeNull();
    const late = await at("2026-12-12T08:00:00Z");
    expect(late.staleReason).toBe("Google ne répond pas.");
    expect(late.kpis[0]!.figure.value).toBe("300");
    await db.update(C).set({ publicConfig: c!.publicConfig }).where(where);
  });

  it("avis supprimés chez Google mais encore dans ALTAIR : la note et le total de Google font foi", async () => {
    const C = schema.integrationConnections;
    const where = eq(C.establishmentId, est);
    const [c] = await db.select().from(C).where(where);
    const rating = { average: 4.8, total: 3, at: "2026-12-08T07:00:00.000Z" };
    await db
      .update(C)
      .set({ publicConfig: { ...(c!.publicConfig as object), rating } })
      .where(where);
    const f = await getGoogleFiche(A.ctx, est, TODAY, db);
    expect(f.rating).toMatchObject({ source: "google", total: 3, average: 4.8 });
    await db.update(C).set({ publicConfig: c!.publicConfig }).where(where);
  });

  it("insightsError : motif affiché au lieu des chiffres", async () => {
    await db
      .update(schema.integrationConnections)
      .set({
        publicConfig: {
          accountName: "accounts/1",
          locationName: "accounts/1/locations/10",
          insightsError: "Accès refusé par Google.",
        },
      })
      .where(
        and(
          eq(schema.integrationConnections.establishmentId, est),
          eq(schema.integrationConnections.provider, "google_business"),
        ),
      );
    const f = await getGoogleFiche(A.ctx, est, TODAY, db);
    expect(f.insights).toBeNull();
    expect(f.kpis[0]!.figure.warnings[0]).toBe("Accès refusé par Google.");
    expect(f.rating!.source).toBe("altair");
  });

  it("relevé ancien : les chiffres s'arrêtent à la veille du relevé, pas à hier", async () => {
    const C = schema.integrationConnections;
    const where = and(eq(C.establishmentId, est), eq(C.provider, "google_business"));
    const [c] = await db.select().from(C).where(where);
    const insights = {
      fetchedAt: "2026-10-20T07:00:00.000Z",
      last28: totals(2),
      prev28: totals(1),
      months: [],
      keywords: [],
      keywordsMonth: null,
      info: null,
    } satisfies GoogleInsights;
    await db
      .update(C)
      .set({ publicConfig: { ...(c!.publicConfig as object), insights, insightsError: null } })
      .where(where);
    const f = await getGoogleFiche(A.ctx, est, TODAY, db);
    expect(f.perfEnd).toBe("2026-10-19");
    expect(f.kpis[0]!.figure.period).toEqual({ from: "2026-09-22", to: "2026-10-19" });
  });

  it("lecture arrêtée : signalée si l'accès est perdu ou en échec depuis un jour, jamais pour une coupure passagère", async () => {
    const C = schema.integrationConnections;
    const fiche = and(eq(C.establishmentId, est), eq(C.provider, "google_business"));
    const compte = and(eq(C.organizationId, A.ctx.organizationId), eq(C.provider, GOOGLE_ACCOUNT_PROVIDER));
    const now = new Date("2026-12-08T12:00:00Z");
    const lu = async (at: string, lastError: string | null, accessAlertAt: string | null = null) => {
      await db
        .update(C)
        .set({
          lastError,
          publicConfig: {
            locationName: "accounts/1/locations/10",
            accessAlertAt,
            rating: { average: 4, total: 3, at },
          },
        })
        .where(fiche);
      return googleReadingProblems(A.ctx, [est], now, db);
    };
    const recent = "2026-12-08T11:00:00.000Z",
      vieux = "2026-12-01T11:00:00.000Z";
    expect(await lu(recent, null)).toEqual([]);
    expect(await lu(recent, "Google ne répond pas.")).toEqual([]);
    expect(await lu(recent, "Accès refusé.", recent)).toMatchObject([{ id: est, reason: "Accès refusé." }]);
    expect(await lu(vieux, "Google ne répond pas.")).toEqual([
      { id: est, name: "Le Patio", since: vieux, reason: "Google ne répond pas." },
    ]);
    await lu(recent, null);
    await db.update(C).set({ status: "error", lastError: "Accès Google retiré." }).where(compte);
    expect(await googleReadingProblems(A.ctx, [est], now, db)).toMatchObject([{ reason: "Accès Google retiré." }]);
    // Personne limitée à un autre établissement, autre organisation : rien n'est révélé.
    expect(await googleReadingProblems({ ...A.ctx, establishmentIds: [] }, [est], now, db)).toEqual([]);
    expect(await googleReadingProblems(B.ctx, [est], now, db)).toEqual([]);
    // Fiche déliée exprès : pas un problème.
    await db.update(C).set({ status: "disabled", publicConfig: {} }).where(fiche);
    expect(await googleReadingProblems(A.ctx, [est], now, db)).toEqual([]);
  });

  it("autre organisation : refusé", async () => {
    await expect(getGoogleFiche(B.ctx, est, TODAY, db)).rejects.toThrow();
  });
});
