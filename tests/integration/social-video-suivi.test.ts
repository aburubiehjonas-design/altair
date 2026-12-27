/** Vidéo acceptée par Facebook puis refusée pendant sa préparation (appli MARKETING, tour 82). */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { seal } from "@/lib/auth/secret-box";
import { db, pool, schema } from "@/lib/db/pool";
import type { MetaFetcher } from "@/lib/social/meta";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { retryPost } from "@/lib/services/marketing/social";
import { recheckFacebookVideos } from "@/lib/services/marketing/social-video-suivi";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives ; aucune requête vers Meta.
const P = schema.socialPosts,
  N = schema.notifications;
const NOW = new Date();
const later = (min: number) => new Date(NOW.getTime() + min * 60_000);
let A: Awaited<ReturnType<typeof makeTenant>>, est: string, videoId: string;
let calls: string[] = [];
const meta =
  (status: number, body: unknown): MetaFetcher =>
  async (url, init) => {
    calls.push(`${init.method} ${new URL(url).pathname.split("/").pop()}`);
    return { status, text: async () => JSON.stringify(body) };
  };
const state = (video_status: string, message?: string) =>
  meta(200, {
    status: { video_status, ...(message ? { processing_phase: { status: "error", error: { message } } } : {}) },
  });
const refused = state("error", "Resolution too low.");
const alerts = () => db.select().from(N).where(eq(N.kind, "social_echec"));
const read = async (id: string) => (await db.select().from(P).where(eq(P.id, id)))[0]!;
async function post(o: Partial<typeof P.$inferInsert> = {}) {
  const [r] = await db
    .insert(P)
    .values({
      organizationId: A.org.id,
      establishmentId: est,
      source: "manuel",
      kind: "reel",
      videoId,
      networks: ["facebook"],
      caption: "En cuisine",
      scheduledAt: NOW,
      publishedAt: NOW,
      status: "publie",
      publicToken: crypto.randomUUID(),
      external: { facebook: { id: "555", permalink: null } },
      ...o,
    })
    .returning({ id: P.id });
  return r!.id;
}

const previousKey = process.env.SECRETS_ENCRYPTION_KEY;
beforeAll(async () => {
  process.env.SECRETS_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  await resetTestDatabase();
  A = await makeTenant("Video", "owner", ["marketing"]);
  const c = await createCompany(A.ctx, { legalName: "Vidéo SAS" });
  est = (await createEstablishment(A.ctx, { companyId: c.id, name: "Chez Vidéo" })).id;
  const [v] = await db
    .insert(schema.socialVideos)
    .values({
      organizationId: A.org.id,
      establishmentId: est,
      fileName: "plat.mp4",
      mime: "video/mp4",
      size: 10,
      parts: 1,
      status: "pret",
      publicToken: "video-fictive",
      createdBy: A.userId,
    })
    .returning({ id: schema.socialVideos.id });
  videoId = v!.id;
  await db.insert(schema.integrationConnections).values({
    organizationId: A.org.id,
    establishmentId: est,
    provider: "meta",
    status: "connected",
    secretEnc: seal("EAAfictif"),
    publicConfig: { pageId: "100200300", igUserId: "987654" },
  });
});
beforeEach(async () => {
  calls = [];
  await db.delete(P);
  await db.delete(N);
});
afterAll(async () => {
  if (previousKey === undefined) delete process.env.SECRETS_ENCRYPTION_KEY;
  else process.env.SECRETS_ENCRYPTION_KEY = previousKey;
  await pool.end();
});

describe("vidéo Facebook relue après l'envoi", () => {
  it("prête : confirmée une fois, plus jamais relue", async () => {
    const id = await post();
    expect(await recheckFacebookVideos(NOW, db, state("ready"))).toEqual({ checked: 1, refused: 0 });
    expect((await read(id)).external.facebook).toMatchObject({ id: "555", prete: true });
    await recheckFacebookVideos(later(60), db, refused);
    expect(calls).toEqual(["GET 555"]);
    expect(await read(id)).toMatchObject({ status: "publie" });
  });

  it("en préparation : relue au plus toutes les 5 minutes, sans déranger personne", async () => {
    await post();
    await recheckFacebookVideos(NOW, db, state("processing"));
    await recheckFacebookVideos(later(2), db, state("processing"));
    expect(calls).toHaveLength(1);
    await recheckFacebookVideos(later(6), db, state("processing"));
    expect(calls).toHaveLength(2);
    expect(await alerts()).toEqual([]);
  });

  it("refusée : en échec avec la raison, une alerte, puis un nouvel essai possible", async () => {
    const id = await post();
    expect(await recheckFacebookVideos(NOW, db, refused)).toEqual({ checked: 1, refused: 1 });
    const p = await read(id);
    expect(p).toMatchObject({ status: "echec", publishedAt: null, external: {} });
    expect(p.lastError).toMatch(/refusée pendant sa préparation \(Resolution too low\)\. Elle n'est pas visible/);
    const [n, ...rest] = await alerts();
    expect(rest).toEqual([]);
    expect(n).toMatchObject({ href: `/reseaux-sociaux/${id}`, readAt: null });
    await recheckFacebookVideos(later(10), db, refused);
    expect(await alerts()).toHaveLength(1);
    await retryPost(A.ctx, id);
    expect((await read(id)).status).toBe("planifie");
    await settleSolvedAlerts(db);
    expect((await alerts())[0]!.readAt).not.toBeNull();
  });

  it("déjà en ligne sur Instagram : « publiée en partie », Instagram reste", async () => {
    const id = await post({
      networks: ["instagram", "facebook"],
      external: { instagram: { id: "777" }, facebook: { id: "555" } },
    });
    await recheckFacebookVideos(NOW, db, refused);
    const p = await read(id);
    expect(p).toMatchObject({ status: "partiel", external: { instagram: { id: "777" } } });
    expect(p.external.facebook).toBeUndefined();
    expect(p.publishedAt).not.toBeNull();
  });

  it("Meta en panne, vidéo supprimée ou réponse inconnue : jamais dite refusée", async () => {
    const id = await post();
    await recheckFacebookVideos(NOW, db, meta(500, { error: { message: "down", code: 2 } }));
    await recheckFacebookVideos(later(6), db, meta(400, { error: { message: "does not exist", code: 100 } }));
    await recheckFacebookVideos(later(12), db, meta(200, { id: "555" }));
    expect(calls).toHaveLength(3);
    expect(await read(id)).toMatchObject({ status: "publie", lastError: null });
    expect(await alerts()).toEqual([]);
  });

  it("publication relancée pendant la lecture : sa nouvelle version reste", async () => {
    const id = await post();
    await recheckFacebookVideos(NOW, db, async (url, init) => {
      await db
        .update(P)
        .set({ status: "planifie", updatedAt: later(1) })
        .where(eq(P.id, id));
      return refused(url, init);
    });
    expect(await read(id)).toMatchObject({ status: "planifie", external: { facebook: { id: "555" } } });
    expect(await alerts()).toEqual([]);
  });

  it("photo, autre réseau ou vidéo de plus de deux jours : rien n'est lu", async () => {
    await post({ kind: "post", videoId: null, image: Buffer.from("image fictive"), imageMime: "image/png" });
    await post({ networks: ["instagram"], external: { instagram: { id: "777" } } });
    await post({ publishedAt: later(-3 * 1440) });
    expect(await recheckFacebookVideos(NOW, db, refused)).toEqual({ checked: 0, refused: 0 });
    expect(calls).toEqual([]);
  });
});
