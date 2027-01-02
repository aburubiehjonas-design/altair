import { createHash } from "node:crypto";
import { createCanvas } from "@napi-rs/canvas";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { generateGooglePostDrafts } from "@/lib/services/marketing/google-posts-brouillons";
import { saveGooglePostSettings } from "@/lib/services/marketing/google-posts-reglages";
import { googlePhotoLibrary } from "@/lib/services/marketing/google-posts-visuels";
import { gatherCommonFacts } from "@/lib/services/marketing/post-facts";
import { generateAutoPosts, getSocialAuto, saveSocialAuto } from "@/lib/services/marketing/social-auto";
import { socialPhotoLibrary } from "@/lib/services/marketing/social-images";
import { linkXhsAccount, saveXhsSettings, xhsPhotosManquantes } from "@/lib/services/marketing/xiaohongshu";
import { prepareXhsPosts } from "@/lib/services/marketing/xiaohongshu-auto";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Tour 123 : beaucoup de photos d'un autre restaurant ne doivent ni partir ici, ni cacher les notres, ni laisser croire que tout va bien (C21-288). */
const NOW = new Date("2026-10-06T08:00:00Z"); // mardi, 10 h à Paris
const M = schema.mediaAssets;
let A: Awaited<ReturnType<typeof makeTenant>>, est: string, jpeg: Buffer, notre: string, interne: string;

const photos = (titles: string[], createdAt: Date) =>
  db
    .insert(M)
    .values(
      titles.map((title) => ({
        organizationId: A.org.id,
        establishmentId: null,
        title,
        source: "upload" as const,
        mime: "image/jpeg",
        data: jpeg,
        size: jpeg.length,
        sha256: createHash("sha256").update(title).digest("hex"),
        createdAt,
      })),
    )
    .returning({ id: M.id });

beforeAll(async () => {
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", (u: string | URL | Request, init?: RequestInit) => {
    if (/google|facebook|instagram/.test(String(u))) throw new Error("Appel réseau réel interdit dans les tests");
    return real(u, init);
  });
  await resetTestDatabase();
  A = await makeTenant("Groupe fictif", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Groupe SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot Fictif", city: "Lyon" })).id;
  await createEstablishment(A.ctx, { companyId: co.id, name: "La Cantine Bleue", city: "Lyon" });
  const c = createCanvas(640, 480);
  c.getContext("2d").fillRect(0, 0, 640, 480);
  jpeg = Buffer.from(await c.encode("jpeg", 60));
  await photos(
    Array.from({ length: 205 }, (_, i) => `La Cantine Bleue, salle ${i + 1}`),
    new Date("2026-01-01T10:00:00Z"),
  );
  await saveSocialAuto(
    A.ctx,
    est,
    {
      enabled: true,
      networks: ["instagram", "facebook"],
      mode: "weekdays",
      weekdays: [3],
      perWeek: 1,
      time: "12:00",
      srcPhotos: true,
      srcClosures: false,
      srcBestSellers: false,
      srcSeasonal: false,
      srcReviews: false,
      requireApproval: true,
    },
    NOW,
  );
  await linkXhsAccount(A.ctx, {
    establishmentId: est,
    name: "Compte fictif",
    profile: "https://www.xiaohongshu.com/user/profile/5f00abce",
  });
  await saveXhsSettings(A.ctx, est, { autoPhotos: true }, NOW, db, { weekdays: [3], time: "12:00" });
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});

describe("205 photos d'un autre restaurant du compte", () => {
  it("rien d'autre : rien ne part, et c'est dit", async () => {
    // Une photo à usage interne ne compte pas non plus (C04-486).
    interne = (await photos(["Facture metro"], new Date("2026-01-15T10:00:00Z")))[0]!.id;
    expect(await generateAutoPosts(NOW)).toBe(0);
    expect(await prepareXhsPosts(NOW)).toBe(0);
    expect((await getSocialAuto(A.ctx, est, NOW)).hasPhoto).toBe(false);
    expect(await xhsPhotosManquantes(A.ctx, est)).toBe("aucune");
  });

  it("une photo à nous derrière elles : Instagram, Xiaohongshu et Google la trouvent, les listes l'annoncent", async () => {
    notre = (await photos(["Tarte au citron"], new Date("2026-02-01T10:00:00Z")))[0]!.id;
    expect((await getSocialAuto(A.ctx, est, NOW)).hasPhoto).toBe(true);
    expect(await xhsPhotosManquantes(A.ctx, est)).toBeNull();
    const social = await socialPhotoLibrary(A.ctx, est);
    expect(social.photos).toHaveLength(207); // rien n'est caché
    expect(social.photos.filter((p) => p.rank !== null).map((p) => [p.id, p.rank])).toEqual([[notre, 1]]);
    const google = await googlePhotoLibrary(A.ctx, est);
    expect(google.photos.filter((p) => p.rank).map((p) => [p.id, p.rank])).toEqual([[notre, 1]]);
    expect(google.photos.filter((p) => p.otherPlace)).toHaveLength(206);

    expect(social.photos.find((p) => p.id === interne)!.rank).toBeNull();
    expect(await generateAutoPosts(NOW)).toBe(1);
    const [s] = await db.select().from(schema.socialPosts).where(eq(schema.socialPosts.establishmentId, est));
    expect(s!.mediaIds).toEqual([notre]);
    expect(await prepareXhsPosts(NOW)).toBe(1);
    const X = schema.xiaohongshuPosts;
    const [x] = await db.select().from(X).where(eq(X.establishmentId, est));
    expect(x!.mediaIds).toEqual([notre]);

    await saveGooglePostSettings(
      A.ctx,
      est,
      {
        enabled: true,
        scheduleMode: "per_week",
        weekdays: [],
        perWeek: 7,
        postTime: "10:00",
        leadHours: 24,
        srcMenu: false,
        srcEvents: false,
        srcHours: false,
        srcBestSellers: false,
        srcSeasonal: false,
        srcReviews: false,
        srcPhotos: true,
        reviewMinRating: 5,
        language: "fr",
      },
      NOW,
    );
    await generateGooglePostDrafts(NOW);
    const G = schema.googlePosts;
    const g = await db.select({ m: G.photoMediaId }).from(G).where(eq(G.establishmentId, est));
    expect(g).toEqual([{ m: notre }]);
  });

  it("un avis qui nomme l'autre restaurant n'est jamais cité, le suivant l'est", async () => {
    const R = schema.reviews;
    const avis = (text: string) => ({
      organizationId: A.org.id,
      establishmentId: est,
      source: "google" as const,
      reviewedOn: "2026-10-04",
      rating: 5,
      text,
      fingerprint: createHash("sha256").update(text).digest("hex"),
      createdBy: A.ctx.userId,
    });
    await db
      .insert(R)
      .values([
        avis("Encore meilleur qu'à La Cantine Bleue, un repas délicieux."),
        avis("Un repas délicieux et un accueil très chaleureux."),
      ]);
    const lus = await db
      .select({ id: R.id })
      .from(R)
      .where(and(eq(R.organizationId, A.org.id), eq(R.establishmentId, est)));
    expect(lus).toHaveLength(2);
    const facts = await gatherCommonFacts(
      null,
      {
        organizationId: A.org.id,
        establishmentId: est,
        srcMenu: false,
        srcEvents: false,
        srcHours: false,
        srcBestSellers: false,
        srcSeasonal: false,
        srcReviews: true,
        reviewMinRating: 5,
      },
      "2026-10-07",
      NOW,
      db,
      new Set(),
    );
    expect(facts.map((f) => (f.source === "avis" ? f.excerpt : f.source))).toEqual([
      expect.stringContaining("accueil très chaleureux"),
    ]);
  });
});
