/**
 * Audit 360°, chantier 04, tours 199 à 201 : une photo arrivée incomplète reste visible dans « Mes photos », mais n'est
 * plus proposée à la publication (C04-465) et Xiaohongshu ne la prend plus seule (C04-466). Images dessinées ici.
 */
import { createHash } from "node:crypto";
import { createCanvas } from "@napi-rs/canvas";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { googlePhotoLibrary, googlePostPhotos } from "@/lib/services/marketing/google-posts-visuels";
import { sharedCampaignPhotos } from "@/lib/services/marketing/group-campaigns";
import { uploadMedia } from "@/lib/services/marketing/media";
import { photosCoupees } from "@/lib/services/marketing/photos-coupees";
import { socialInsights } from "@/lib/services/marketing/social-insights";
import { socialPhotoLibrary } from "@/lib/services/marketing/social-images";
import { freshPhoto } from "@/lib/services/marketing/xiaohongshu-commun";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>, est: string;
const ids: Record<string, string> = {};

async function image(format: "jpeg" | "png" | "webp", color: string) {
  const c = createCanvas(400, 300);
  const g = c.getContext("2d");
  g.fillStyle = color;
  g.fillRect(0, 0, 400, 300);
  g.fillStyle = "#fff";
  for (let i = 0; i < 60; i++) g.fillRect((i * 37) % 400, (i * 53) % 300, 20, 9);
  if (format === "png") return new Uint8Array(await c.encode("png"));
  return new Uint8Array(format === "jpeg" ? await c.encode("jpeg", 90) : await c.encode("webp", 90));
}

beforeAll(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  await resetTestDatabase();
  A = await makeTenant("Coupées", "owner", ["haccp", "rh", "achats", "marketing"]);
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Coupées SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot Test" })).id;
  const put = async (title: string, bytes: Uint8Array, establishmentId: string | null = est) => {
    // Rangée avant que le serveur refuse une photo coupée (C04-472) : écrite directement.
    if (title.endsWith("coupée")) {
      const [m] = await db
        .insert(schema.mediaAssets)
        .values({
          organizationId: A.org.id,
          establishmentId,
          title,
          source: "upload",
          mime: `image/${title.startsWith("groupe") ? "jpeg" : title.split(" ")[0]}`,
          data: Buffer.from(bytes),
          size: bytes.length,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        })
        .returning({ id: schema.mediaAssets.id });
      ids[title] = m!.id;
    } else ids[title] = (await uploadMedia(A.ctx, { bytes, title, establishmentId })).id;
  };
  let hue = 0;
  // Les coupées d'abord : sans contrôle, elles seraient prises en premier.
  for (const f of ["jpeg", "png", "webp"] as const) {
    const b = await image(f, `hsl(${(hue += 40)} 60% 50%)`);
    await put(`${f} coupée`, b.slice(0, Math.floor(b.length * 0.6)));
  }
  for (const f of ["jpeg", "png", "webp"] as const)
    await put(`${f} entière`, await image(f, `hsl(${(hue += 40)} 60% 50%)`));
  const j = await image("jpeg", "#123456");
  await put("photo animée", new Uint8Array([...j, 1, 2, 3, 4]));
  await put("groupe coupée", (await image("jpeg", "#654321")).slice(0, 900), null);
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});

const COUPEES = ["jpeg coupée", "png coupée", "webp coupée", "groupe coupée"];
const nom = (id: string) => Object.keys(ids).find((k) => ids[k] === id)!;

describe("photos arrivées incomplètes", () => {
  it("les reconnaît dans les trois formats, une photo animée d'Android reste bonne", async () => {
    const all = Object.values(ids);
    for (let i = 0; i < 2; i++)
      expect([...(await photosCoupees(A.ctx.organizationId, all, db))].map(nom).sort()).toEqual([...COUPEES].sort());
  });

  it("n'apprend rien d'une photo d'une autre organisation", async () => {
    vi.resetModules();
    const neuf = await import("@/lib/services/marketing/photos-coupees");
    expect((await neuf.photosCoupees(B.ctx.organizationId, Object.values(ids), db)).size).toBe(0);
  });

  it("Google : montrées et signalées dans Mes photos, absentes du choix d'une actualité", async () => {
    const lib = await googlePhotoLibrary(A.ctx, est);
    expect(
      lib.photos
        .filter((p) => p.unusable)
        .map((p) => p.title)
        .sort(),
    ).toEqual([...COUPEES].sort());
    const pick = await googlePostPhotos(A.ctx, est, ids["jpeg coupée"]!);
    expect(pick.photos.map((p) => p.title).filter((t) => COUPEES.includes(t))).toEqual([]);
    expect(pick.total).toBe(4);
  });

  it("Instagram et Facebook : ni rang, ni compte parmi les jamais publiées", async () => {
    const lib = await socialPhotoLibrary(A.ctx, est);
    expect(lib.photos).toHaveLength(8);
    expect(lib.unused).toBe(4);
    expect(lib.photos.filter((p) => p.coupee).every((p) => p.rank === null)).toBe(true);
    expect(lib.photos.filter((p) => p.rank === 1).map((p) => p.coupee)).toEqual([false]);
  });

  it("Xiaohongshu : la prochaine photo prise seule est entière", async () => {
    const p = await freshPhoto(A.ctx.organizationId, est, db);
    expect(p).not.toBeNull();
    expect(COUPEES).not.toContain(p!.title);
  });

  it("campagne du groupe : une photo commune incomplète n'est pas proposée", async () => {
    expect(await sharedCampaignPhotos(A.ctx)).toEqual({ photos: [], total: 0 });
  });
});

describe("« Publiée le », seulement pour ce qui a paru (C04-467)", () => {
  const jour = (n: number) => new Date(Date.now() + n * 86_400_000);
  it("Instagram et Facebook : un envoi en échec ne compte pas, une publication prévue le dit", async () => {
    const put = (status: string, title: string, scheduledAt: Date, publishedAt: Date | null = null) =>
      db.insert(schema.socialPosts).values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        kind: "post",
        caption: title,
        networks: ["facebook"],
        mediaIds: [ids[title]!],
        scheduledAt,
        publishedAt,
        status,
        source: "manuel",
        publicToken: title.padEnd(32, "x").replace(/[^a-z]/g, "x"),
      } as typeof schema.socialPosts.$inferInsert);
    await put("echec", "jpeg entière", jour(-3));
    await put("planifie", "png entière", jour(3));
    await put("publie", "webp entière", jour(-5), jour(-4));
    const lib = await socialPhotoLibrary(A.ctx, est);
    const p = (t: string) => lib.photos.find((x) => x.title === t)!;
    expect([p("jpeg entière").lastUse, p("jpeg entière").prevue]).toEqual([null, null]);
    expect([p("png entière").lastUse, !!p("png entière").prevue]).toEqual([null, true]);
    expect(Math.abs(p("webp entière").lastUse!.getTime() - jour(-4).getTime())).toBeLessThan(60_000);
    expect(lib.unused).toBe(2);
    // « Idées » dit le même nombre que « Mes photos ».
    const idee = (await socialInsights(A.ctx, est)).ideas.find((i) => i.kind === "photos");
    expect(idee?.title).toBe("2 photos jamais publiées");
  });

  it("Google : une actualité refusée n'a rien publié", async () => {
    const put = (status: string, title: string, scheduledFor: Date) =>
      db.insert(schema.googlePosts).values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        summary: title,
        topicType: "STANDARD",
        generator: "humain",
        publicToken: `g${title}`.replace(/[^a-z]/g, "x").padEnd(32, "x"),
        source: "manuel",
        photoMediaId: ids[title]!,
        scheduledFor,
        status,
      } as typeof schema.googlePosts.$inferInsert);
    await put("echec", "jpeg entière", jour(-3));
    await put("planifie", "png entière", jour(3));
    await put("publie", "webp entière", jour(-5));
    const lib = await googlePhotoLibrary(A.ctx, est);
    const p = (t: string) => lib.photos.find((x) => x.title === t)!;
    expect(p("jpeg entière")).toMatchObject({ posts: 0, lastPostAt: null, prevue: null });
    expect(p("png entière")).toMatchObject({ posts: 1, published: 0, lastPostAt: null });
    expect(p("png entière").prevue).not.toBeNull();
    expect(p("webp entière")).toMatchObject({ posts: 1, published: 1, prevue: null });
  });
});
