import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema, type DB } from "@/lib/db/pool";
import type { GoogleFetcher } from "@/lib/google/business";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { GOOGLE_ACCOUNT_PROVIDER, sealGoogleTokens } from "@/lib/services/account/google-account";
import { removePublishedReply } from "@/lib/services/marketing/avis-auto-actions";
import { publishDueGooglePosts } from "@/lib/services/marketing/google-posts-envoi";
import { correctOnGoogle } from "@/lib/services/marketing/google-posts-en-ligne";
import { removeFromGoogle } from "@/lib/services/marketing/google-posts";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Tour 103 : Google fait ce qu'on lui demande puis répond « indisponible » ou coupe (C21-265, C21-266).
 * Google n'est JAMAIS appelé : faux Google injecté.
 */
process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client.apps.googleusercontent.com";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-client-secret";
process.env.APP_URL = "https://altair.test";

const L = "accounts/1/locations/10";
const G = schema.googlePosts,
  V = schema.reviews,
  IC = schema.integrationConnections;
const T = new Date("2026-12-01T10:00:00Z");
const TEXTE = "Ce midi, plat du jour maison et dessert offert aux enfants.";
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
let enLigne: { name: string; summary: string; state: string; createTime: string }[] = [];
let reponse: string | null = null;
let creations = 0;
/** Réponse de Google aux écritures : `fait` = il l'a quand même appliquée. */
let panne: { status: number; fait: boolean } | null = null;

const res = (status: number, body: unknown): Awaited<ReturnType<GoogleFetcher>> => ({
  status,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});
const google: GoogleFetcher = async (url, init) => {
  const chemin = new URL(url).pathname.replace("/v4/", "");
  const lecture = init.method === "GET";
  if (!lecture && panne && !panne.fait) return res(panne.status, {});
  const fin = (body: unknown) => {
    if (lecture || !panne) return res(200, body);
    if (panne.status === 0) throw new Error("coupure");
    return res(panne.status, {});
  };
  if (chemin.startsWith(`${L}/reviews/`)) {
    if (init.method === "DELETE") reponse = null;
    return fin({
      name: `${L}/reviews/r1`,
      reviewId: "r1",
      starRating: "FIVE",
      createTime: T.toISOString(),
      updateTime: T.toISOString(),
      ...(reponse ? { reviewReply: { comment: reponse, updateTime: T.toISOString() } } : {}),
    });
  }
  if (chemin === `${L}/localPosts`) {
    if (lecture) return fin({ localPosts: enLigne });
    creations++;
    const { summary } = JSON.parse(init.body!) as { summary: string };
    const p = { name: `${L}/localPosts/n${creations}`, summary, state: "LIVE", createTime: new Date().toISOString() };
    enLigne.push(p);
    return fin(p);
  }
  const p = enLigne.find((x) => x.name === chemin);
  if (!p) return res(404, {});
  if (init.method === "DELETE") enLigne = enLigne.filter((x) => x !== p);
  if (init.method === "PATCH") p.summary = (JSON.parse(init.body!) as { summary: string }).summary;
  return fin(p);
};
const actualite = async (v: Partial<typeof G.$inferInsert>) =>
  (
    await db
      .insert(G)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        source: "manuel",
        topicType: "STANDARD",
        summary: TEXTE,
        generator: "humain",
        status: "planifie",
        scheduledFor: T,
        nextAttemptAt: T,
        approvedBy: A.userId,
        approvedAt: T,
        createdBy: A.userId,
        publicToken: `jeton-${Math.random()}`,
        ...v,
      })
      .returning()
  )[0]!;
const lue = async (id: string) => (await db.select().from(G).where(eq(G.id, id)))[0]!;
const publiee = async () => {
  enLigne = [{ name: `${L}/localPosts/p1`, summary: TEXTE, state: "LIVE", createTime: T.toISOString() }];
  return actualite({ status: "publie", googleName: enLigne[0]!.name, publishedAt: T });
};
const plusTard = (min: number) => new Date(T.getTime() + min * 60_000);

beforeAll(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  await resetTestDatabase();
  A = await makeTenant("Pannes", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Pannes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot", city: "Lyon" })).id;
  const cle = { organizationId: A.org.id, status: "connected" as const };
  await db.insert(IC).values([
    {
      ...cle,
      provider: GOOGLE_ACCOUNT_PROVIDER,
      secretEnc: sealGoogleTokens({ accessToken: "x", refreshToken: "y", expiresAt: "2030-01-01T00:00:00Z" }),
      publicConfig: { connectedBy: A.userId, account: "resto@exemple.fr", businessProfile: true, scopes: [] },
    },
    {
      ...cle,
      establishmentId: est,
      provider: "google_business",
      publicConfig: { accountName: "accounts/1", locationName: L, title: "Le Bistrot" },
    },
  ]);
});
beforeEach(async () => {
  await db.delete(G).where(eq(G.organizationId, A.org.id));
  await db.delete(V).where(eq(V.organizationId, A.org.id));
  enLigne = [];
  reponse = null;
  panne = null;
  creations = 0;
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});

describe("Tour 103 : Google a fait le geste mais répond en panne", () => {
  it("actualité créée malgré un 503 : retrouvée au nouvel essai, jamais publiée deux fois (C21-265)", async () => {
    const p = await actualite({});
    panne = { status: 503, fait: true };
    await publishDueGooglePosts(plusTard(1), null, db, google);
    expect(await lue(p.id)).toMatchObject({ status: "echec", googleName: null });
    panne = null;
    expect((await publishDueGooglePosts(plusTard(20), null, db, google)).published).toBe(1);
    expect(creations).toBe(1);
    expect(await lue(p.id)).toMatchObject({ status: "publie", googleName: enLigne[0]!.name, lastError: null });
  });

  it("texte réécrit entre la panne et le nouvel essai : corrigé sur place, jamais une seconde actualité (C21-268)", async () => {
    const p = await actualite({});
    panne = { status: 503, fait: true };
    await publishDueGooglePosts(plusTard(1), null, db, google);
    panne = null;
    const summary = "Ce midi, la fondue maison est à 24 € par personne.";
    await db.update(G).set({ summary }).where(eq(G.id, p.id));
    await publishDueGooglePosts(plusTard(20), null, db, google);
    expect(enLigne.map((x) => x.summary)).toEqual([summary]);
    expect(await lue(p.id)).toMatchObject({ status: "publie", googleName: enLigne[0]!.name, summary });
  });

  it("503 sans création : renvoyée, même si une autre actualité d'ALTAIR porte le même texte (C21-265)", async () => {
    const autre = await publiee();
    enLigne[0]!.createTime = new Date().toISOString();
    const p = await actualite({});
    panne = { status: 503, fait: false };
    await publishDueGooglePosts(plusTard(1), null, db, google);
    panne = null;
    await publishDueGooglePosts(plusTard(20), null, db, google);
    expect(creations).toBe(1);
    const fin = await lue(p.id);
    expect(fin.status).toBe("publie");
    expect(fin.googleName).not.toBe(autre.googleName);
  });

  it.each([503, 0])("texte corrigé, réponse %i : le même texte ici et sur Google (C21-266)", async (status) => {
    const p = await publiee();
    panne = { status, fait: true };
    expect(await correctOnGoogle(A.ctx, p.id, "La fondue est à 24 € ce soir.", "", T, db, google)).toBe(true);
    expect((await lue(p.id)).summary).toBe(enLigne[0]!.summary);
    panne = { status: 503, fait: false };
    await expect(correctOnGoogle(A.ctx, p.id, "Un autre texte encore.", "", T, db, google)).rejects.toThrow();
    expect((await lue(p.id)).summary).toBe(enLigne[0]!.summary);
  });

  it.each([503, 0])("actualité retirée, réponse %i : retirée ici aussi (C21-266)", async (status) => {
    const p = await publiee();
    panne = { status: 503, fait: false };
    await expect(removeFromGoogle(A.ctx, p.id, T, db, google)).rejects.toThrow();
    expect((await lue(p.id)).status).toBe("publie");
    panne = { status, fait: true };
    await removeFromGoogle(A.ctx, p.id, T, db, google);
    expect((await lue(p.id)).status).toBe("retire");
  });

  it.each([503, 0])("réponse à un avis retirée, réponse %i : retirée ici aussi (C21-266)", async (status) => {
    reponse = "Merci beaucoup";
    const [r] = await db
      .insert(V)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        source: "google",
        reviewedOn: "2026-11-20",
        rating: 5,
        fingerprint: "r1",
        externalName: `${L}/reviews/r1`,
        replyText: reponse,
        repliedAt: T,
        createdBy: A.userId,
      })
      .returning();
    const lu = async () => (await db.select().from(V).where(eq(V.id, r!.id)))[0]!.replyText;
    panne = { status: 503, fait: false };
    await expect(removePublishedReply(A.ctx, r!.id, "Merci beaucoup", T, db, google)).rejects.toThrow();
    expect(await lu()).toBe("Merci beaucoup");
    panne = { status, fait: true };
    await removePublishedReply(A.ctx, r!.id, "Merci beaucoup", T, db, google);
    expect(await lu()).toBeNull();
  });
});

describe("Tour 104 : Google a fait le geste, la base tombe en panne au moment de le noter (C21-267)", () => {
  /** Vraie base dont l'écriture échoue `fois` fois après l'appel à Google. */
  const enPanne = (fois: number) => {
    let reste = fois;
    return new Proxy(db, {
      get(t, k) {
        if (k === "transaction")
          return (fn: Parameters<DB["transaction"]>[0]) =>
            t.transaction(async (tx) => {
              await fn(tx);
              if (reste-- > 0) throw new Error("panne simulée");
            });
        const v = Reflect.get(t, k) as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
      },
    }) as DB;
  };
  const gestes = {
    retirer: (id: string, d: DB) => removeFromGoogle(A.ctx, id, T, d, google),
    corriger: (id: string, d: DB) => correctOnGoogle(A.ctx, id, "La fondue est à 24 € ce soir.", "", T, d, google),
  };

  it.each(["retirer", "corriger"] as const)("%s : panne passagère, le geste est noté une fois", async (g) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const p = await publiee();
    await gestes[g](p.id, enPanne(1));
    expect(await lue(p.id)).toMatchObject(
      g === "retirer" ? { status: "retire" } : { status: "publie", summary: enLigne[0]!.summary },
    );
    const J = schema.auditLog;
    expect(await db.select().from(J).where(eq(J.entityId, p.id))).toHaveLength(1);
  });

  it.each(["retirer", "corriger"] as const)("%s : panne qui dure, jamais « rien n'a été modifié »", async (g) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const p = await publiee();
    await expect(gestes[g](p.id, enPanne(2))).rejects.toThrow(/Google a bien fait la modification/);
  });
});
