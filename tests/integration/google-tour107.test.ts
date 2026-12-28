import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { GOOGLE_ACCOUNT_PROVIDER, sealGoogleTokens } from "@/lib/services/account/google-account";
import { noLongerTrue, REVIEW_CHANGED } from "@/lib/services/marketing/post-facts";
import { reviewRewritten } from "@/lib/services/marketing/google-avis-changements";
import { publishDueGooglePosts } from "@/lib/services/marketing/google-posts-envoi";
import { makeTenant, resetTestDatabase } from "./helpers";

process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client.apps.googleusercontent.com";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-client-secret";
process.env.APP_URL = "https://altair.test";

/** Tour 107 : l'avis cité par une actualité change entre sa préparation et son envoi automatique (C21-271). */
let A: Awaited<ReturnType<typeof makeTenant>>, est: string, avis: string;
const R = schema.reviews;
const TEXTE = "Très bon accueil, la blanquette est un régal !";

beforeAll(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  await resetTestDatabase();
  A = await makeTenant("Avis cité", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Avis cité SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot", city: "Lyon" })).id;
});
beforeEach(async () => {
  await db.delete(R);
  const [r] = await db
    .insert(R)
    .values({
      organizationId: A.org.id,
      establishmentId: est,
      source: "google",
      reviewedOn: "2026-11-25",
      rating: 5,
      text: TEXTE,
      fingerprint: "a1",
      createdBy: A.userId,
    })
    .returning({ id: R.id });
  avis = r!.id;
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});

const relire = (o: Partial<Parameters<typeof noLongerTrue>[0]> = {}) =>
  noLongerTrue(
    {
      organizationId: A.org.id,
      establishmentId: est,
      source: "avis",
      sourceKey: avis,
      mediaIds: [],
      day: "2026-12-02",
      announced: { day: "" },
      review: { stars: 5, quote: TEXTE },
      ...o,
    },
    db,
  );
const change = (v: Partial<typeof R.$inferInsert>) => db.update(R).set(v).where(eq(R.id, avis));

describe("Tour 107 : avis cité relu juste avant l'envoi", () => {
  it("inchangé ou seulement complété : l'actualité part", async () => {
    expect(await relire()).toBeNull();
    await change({ text: `${TEXTE} Nous reviendrons en famille.` });
    expect(await relire()).toBeNull();
    // Extrait coupé à la préparation, ou publication sans étoiles ni guillemets.
    expect(await relire({ review: { stars: null, quote: "Très bon accueil, la…" } })).toBeNull();
    expect(await relire({ review: { stars: null, quote: null } })).toBeNull();
  });

  it("note baissée, texte réécrit, plainte ajoutée, avis supprimé : retenue", async () => {
    await change({ rating: 1 });
    expect(await relire()).toBe(REVIEW_CHANGED);
    await change({ rating: 5, text: "Nous avons passé une bonne soirée entre amis." });
    expect(await relire()).toBe(REVIEW_CHANGED);
    await change({ text: `${TEXTE} Mais nous avons eu une intoxication alimentaire.` });
    expect(await relire()).toBe(REVIEW_CHANGED);
    await change({ text: null });
    expect(await relire()).toBe(REVIEW_CHANGED);
    await db.delete(R);
    expect(await relire()).toBe(REVIEW_CHANGED);
  });

  it("actualité automatique : rendue à l'équipe avec sa raison, rien n'est envoyé à Google", async () => {
    const G = schema.googlePosts,
      GS = schema.googlePostSettings,
      at = new Date("2026-12-02T09:00:00Z");
    const relie = { organizationId: A.org.id, status: "connected" as const };
    await db.insert(schema.integrationConnections).values([
      {
        ...relie,
        provider: GOOGLE_ACCOUNT_PROVIDER,
        secretEnc: sealGoogleTokens({ accessToken: "x", refreshToken: "y", expiresAt: "2039-01-01T00:00:00Z" }),
        publicConfig: {
          connectedBy: A.userId,
          connectedAt: "2026-11-01T00:00:00Z",
          businessProfile: true,
          scopes: [],
        },
      },
      {
        ...relie,
        establishmentId: est,
        provider: "google_business",
        publicConfig: { accountName: "accounts/1", locationName: "accounts/1/locations/10", title: "Le Bistrot" },
      },
    ]);
    const [p] = await db
      .insert(G)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        source: "avis",
        sourceKey: avis,
        facts: { source: "avis", key: avis, rating: 5, excerpt: TEXTE },
        summary: `⭐⭐⭐⭐⭐ Merci à nos clients !\n\n« ${TEXTE} »`,
        generator: "modele",
        publicToken: "jeton-tour-107",
        status: "planifie",
        scheduledFor: at,
        nextAttemptAt: at,
      })
      .returning({ id: G.id });
    await db.insert(GS).values({
      organizationId: A.org.id,
      establishmentId: est,
      enabled: true,
      autopublish: true,
      enabledBy: A.userId,
      enabledAt: at,
      confirmation: "ok",
    });
    await change({ rating: 1, text: "Service catastrophique hier soir, je retire mes compliments." });
    await publishDueGooglePosts(at, null, db, () => {
      throw new Error("Google ne doit pas être appelé");
    });
    const [after] = await db.select().from(G).where(eq(G.id, p!.id));
    expect(after).toMatchObject({ status: "brouillon", lastError: REVIEW_CHANGED });
    const [j] = await db
      .select({ after: schema.auditLog.after })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, p!.id), eq(schema.auditLog.action, "google_post.unapproved")));
    expect(j!.after).toEqual({ reason: "review" });
  });

  it("actualité déjà en ligne qui cite l'avis baissé : l'alerte le dit, plus une fois retirée de Google", async () => {
    const G = schema.googlePosts;
    const alerte = async () => {
      await db.delete(schema.notifications);
      await db.transaction((tx) =>
        reviewRewritten(tx, A.org.id, est, avis, { from: 5, to: 1, topics: [], answered: false, settled: false }),
      );
      return (await db.select({ b: schema.notifications.body }).from(schema.notifications))[0]!.b;
    };
    expect(await alerte()).not.toMatch(/actualités Google/);
    await db.insert(G).values({
      organizationId: A.org.id,
      establishmentId: est,
      source: "avis",
      sourceKey: avis,
      facts: { source: "avis", key: avis, rating: 5, excerpt: TEXTE },
      summary: `« ${TEXTE} »`,
      generator: "modele",
      publicToken: "jeton-en-ligne",
      status: "publie",
      scheduledFor: new Date("2026-12-01T09:00:00Z"),
      publishedAt: new Date("2026-12-01T09:00:00Z"),
      googleName: "accounts/1/locations/10/localPosts/1",
    });
    expect(await alerte()).toMatch(/Une de vos actualités Google, publiée ou programmée, cite encore l'ancien avis/);
    await db.update(G).set({ googleState: "DELETED" });
    expect(await alerte()).not.toMatch(/actualités Google/);
  });
});
