/**
 * File d'envoi des réponses aux avis (audit 360°, chantier 21, tour 14) : un établissement qui ne peut pas publier ne bloque
 * pas les autres, un accès refusé fait attendre les réponses avec une seule alerte, un débit dépassé arrête la passe, et une
 * réponse déjà partie n'est jamais dite « modifiée » ou « annulée ». Google n'est JAMAIS appelé (faux Google injecté).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, like } from "drizzle-orm";
import { db, pool, schema, type DB } from "@/lib/db/pool";
import type { GoogleFetcher } from "@/lib/google/business";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { GOOGLE_ACCOUNT_PROVIDER, sealGoogleTokens } from "@/lib/services/account/google-account";
import {
  ALREADY_LEFT,
  cancelScheduledReply,
  editScheduledReply,
  oldReviewsState,
  publishDueReplies,
  publishNow,
} from "@/lib/services/marketing/review-autopublish";
import { makeTenant, resetTestDatabase } from "./helpers";

process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client.apps.googleusercontent.com";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-client-secret";
process.env.APP_URL = "https://altair.test";

const C = schema.integrationConnections,
  P = schema.reviewPublications,
  V = schema.reviews;
const LOC = "accounts/1/locations/10";
const T0 = new Date("2026-12-21T10:00:00Z");
const min = (n: number) => new Date(T0.getTime() + n * 60_000);
let mode: "ok" | 403 | 429 = "ok";
const calls: string[] = [];
const res = (status: number, body: unknown): Awaited<ReturnType<GoogleFetcher>> => ({
  status,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});
const fake: GoogleFetcher = async (url, init) => {
  calls.push(`${init.method} ${new URL(url).pathname}`);
  if (mode === 403) return res(403, { error: { status: "PERMISSION_DENIED", message: "no permission" } });
  if (mode === 429) return res(429, { error: { status: "RESOURCE_EXHAUSTED" } });
  return init.method === "PUT"
    ? res(200, { ...(JSON.parse(init.body!) as object), reviewReplyState: "PENDING" })
    : res(200, { starRating: "FIVE" });
};

let A: Awaited<ReturnType<typeof makeTenant>>, linked: string, unlinked: string;
let seq = 0;
/** Réponses relues par une personne, prêtes à partir. */
async function queue(establishmentId: string, n: number, at: Date) {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const ext = `r${++seq}`;
    const [v] = await db
      .insert(V)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId,
        source: "google",
        createdBy: A.userId,
        reviewedOn: "2026-12-01",
        rating: 5,
        fingerprint: `google:${ext}`,
        externalId: ext,
        externalName: `${LOC}/reviews/${ext}`,
      })
      .returning({ id: V.id });
    await db.insert(P).values({
      organizationId: A.ctx.organizationId,
      establishmentId,
      reviewId: v!.id,
      rating: 5,
      text: "Merci beaucoup !",
      status: "scheduled",
      scheduledFor: at,
      nextAttemptAt: at,
      requestedBy: A.userId,
    });
    ids.push(v!.id);
  }
  return ids;
}
const pubs = (establishmentId: string) => db.select().from(P).where(eq(P.establishmentId, establishmentId));
const alerts = () =>
  db.$count(
    schema.notifications,
    and(
      eq(schema.notifications.organizationId, A.ctx.organizationId),
      like(schema.notifications.title, "Réponses aux avis en attente%"),
    ),
  );
const pass = (at: Date) => publishDueReplies(A.ctx.organizationId, at, db, fake);

beforeAll(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  await resetTestDatabase();
  A = await makeTenant("File", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "File SAS" });
  linked = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  unlinked = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Brasserie" })).id;
  await db.insert(C).values([
    {
      organizationId: A.ctx.organizationId,
      establishmentId: null,
      provider: GOOGLE_ACCOUNT_PROVIDER,
      status: "connected",
      secretEnc: sealGoogleTokens({ accessToken: "t", refreshToken: "r", expiresAt: "2030-01-01T00:00:00Z" }),
      publicConfig: { connectedBy: A.userId, connectedAt: "2026-11-01T00:00:00Z", businessProfile: true },
    },
    {
      organizationId: A.ctx.organizationId,
      establishmentId: linked,
      provider: "google_business",
      status: "connected",
      publicConfig: { accountName: "accounts/1", locationName: LOC, title: "Bistrot" },
    },
  ]);
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});
beforeEach(async () => {
  await db.delete(V).where(eq(V.organizationId, A.ctx.organizationId));
  calls.length = 0;
  mode = "ok";
});

describe("file d'envoi des réponses", () => {
  it("un établissement sans fiche, avec 120 réponses en attente, n'empêche pas l'autre de publier", async () => {
    await queue(unlinked, 120, min(-60));
    await queue(linked, 2, T0);
    expect(await pass(T0)).toMatchObject({ published: 2, failed: 0 });
    expect((await pubs(unlinked)).every((p) => p.status === "scheduled")).toBe(true);
  });

  it("accès refusé : un seul appel, une seule alerte, rien d'abandonné ; tout repart quand l'accès revient", async () => {
    await queue(linked, 5, T0);
    mode = 403;
    expect(await pass(T0)).toMatchObject({ failed: 1, published: 0 });
    expect(calls).toHaveLength(1);
    for (const p of await pubs(linked))
      expect(p).toMatchObject({ attempts: 0, nextAttemptAt: min(60), lastError: expect.stringMatching(/droits/) });
    await pass(min(1));
    expect(calls).toHaveLength(1);
    // Une réponse ajoutée pendant l'attente rejoint les autres, sans deuxième alerte.
    await queue(linked, 1, min(2));
    await pass(min(2));
    expect(await alerts()).toBe(1);
    // Refus qui dure bien au-delà de cinq essais : les réponses attendent toujours, sans nouvelle alerte.
    for (let h = 2; h <= 7; h++) await pass(min(60 * h + 5));
    expect(await alerts()).toBe(1);
    expect((await pubs(linked)).every((p) => p.nextAttemptAt !== null && p.attempts === 0)).toBe(true);
    mode = "ok";
    expect(await pass(min(60 * 8 + 10))).toMatchObject({ published: 6 });
  });

  it("débit dépassé : la passe s'arrête, les autres réponses ne perdent pas d'essai", async () => {
    await queue(linked, 4, T0);
    mode = 429;
    expect(await pass(T0)).toMatchObject({ failed: 1 });
    expect(calls).toHaveLength(1);
    const list = await pubs(linked);
    expect(list.filter((p) => p.attempts === 1 && p.status === "failed")).toHaveLength(1);
    expect(list.filter((p) => p.attempts === 0 && p.status === "scheduled")).toHaveLength(3);
  });

  it("réponse partie entre l'affichage et l'appui : jamais dite modifiée, annulée ou avancée", async () => {
    const [id] = await queue(linked, 1, T0);
    /** La publication démarre juste après la lecture faite par le geste de la personne. */
    const racing = new Proxy(db, {
      get(target, key) {
        if (key !== "transaction") return Reflect.get(target, key) as unknown;
        return async (fn: Parameters<DB["transaction"]>[0]) => {
          await db.update(P).set({ status: "publishing" }).where(eq(P.reviewId, id!));
          return db.transaction(fn);
        };
      },
    });
    const ready = () => db.update(P).set({ status: "scheduled" }).where(eq(P.reviewId, id!));
    await expect(editScheduledReply(A.ctx, id!, "Un autre texte", T0, racing)).rejects.toThrow(ALREADY_LEFT);
    await ready();
    await expect(cancelScheduledReply(A.ctx, id!, T0, racing)).rejects.toThrow(ALREADY_LEFT);
    await ready();
    await expect(publishNow(A.ctx, id!, T0, racing)).rejects.toThrow(ALREADY_LEFT);
    expect((await pubs(linked))[0]).toMatchObject({ text: "Merci beaucoup !", status: "publishing" });
  });

  it("échec définitif : l'avis est à répondre, pas « en cours d'envoi »", async () => {
    await queue(linked, 2, T0);
    await db.update(P).set({ status: "failed", nextAttemptAt: null }).where(eq(P.establishmentId, linked));
    expect(await oldReviewsState(A.ctx, linked)).toMatchObject({ unanswered: 2, pending: 0 });
  });
});
