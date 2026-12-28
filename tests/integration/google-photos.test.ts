/**
 * Actualités Google tirées des photos (v0.280) : une photo par actualité, jamais deux fois la même avant d'avoir utilisé
 * toutes les autres ; une photo au vrai titre peut devenir le sujet ; nom de fichier = image seulement ; WebP converti ;
 * photos de produits jamais utilisées ; réglage coupé = aucune photo. Google n'est jamais appelé (préparation seulement).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { asc, eq } from "drizzle-orm";
import { createCanvas } from "@napi-rs/canvas";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { uploadMedia } from "@/lib/services/marketing/media";
import { generateGooglePostDrafts } from "@/lib/services/marketing/google-posts-brouillons";
import { googlePhotoLibrary } from "@/lib/services/marketing/google-posts-visuels";
import { saveGooglePostSettings } from "@/lib/services/marketing/google-posts-reglages";
import { makeTenant, resetTestDatabase } from "./helpers";

const G = schema.googlePosts,
  M = schema.mediaAssets;
const T = new Date("2026-12-01T08:00:00Z");
const SETTINGS = {
  enabled: true,
  scheduleMode: "weekdays" as const,
  weekdays: [1, 2, 3, 4, 5, 6, 7],
  perWeek: 2,
  postTime: "20:00",
  leadHours: 12,
  srcMenu: false,
  srcEvents: false,
  srcHours: false,
  srcBestSellers: false,
  srcSeasonal: false,
  srcReviews: true,
  srcPhotos: true,
  reviewMinRating: 5,
  defaultCtaType: "CALL",
  defaultCtaUrl: null,
  language: "fr" as const,
};
const runOn = (day: string) => new Date(`${day}T05:05:00Z`); // 6 h 05 à Paris

async function picture(color: string, mime: "png" | "webp" = "png", size = 400) {
  const c = createCanvas(size, size);
  const g = c.getContext("2d");
  g.fillStyle = color;
  g.fillRect(0, 0, size, size);
  return new Uint8Array(mime === "png" ? await c.encode("png") : await c.encode("webp", 90));
}

let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
const ids: Record<string, string> = {};

beforeAll(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  await resetTestDatabase();
  A = await makeTenant("Photos", "owner", ["haccp", "rh", "achats", "marketing"]);
  est = (
    await createEstablishment(A.ctx, {
      companyId: (await createCompany(A.ctx, { legalName: "Photos SAS" })).id,
      name: "Le Patio",
    })
  ).id;
  const list: [string, string, Uint8Array][] = [
    ["burger", "Burger maison", await picture("#c0392b")],
    ["img1", "IMG_0001", await picture("#27ae60")],
    ["img2", "IMG_20261201_120000", await picture("#2980b9", "webp")],
    ["mini", "Mini photo", await picture("#8e44ad", "png", 100)],
  ];
  for (const [i, [k, title, bytes]] of list.entries()) {
    ids[k] = (await uploadMedia(A.ctx, { bytes, title, establishmentId: est })).id;
    await db
      .update(M)
      .set({ createdAt: new Date(T.getTime() - (10 - i) * 3_600_000) })
      .where(eq(M.id, ids[k]!));
  }
  // Photo de produit du catalogue d'achats : jamais publiée sur Google.
  const prod = await uploadMedia(A.ctx, { bytes: await picture("#f1c40f"), title: "Farine T55", establishmentId: est });
  await db
    .update(M)
    .set({ source: "produit", createdAt: new Date(T.getTime() - 20 * 3_600_000) })
    .where(eq(M.id, prod.id));
  ids.produit = prod.id;
  for (let n = 0; n < 6; n++) {
    await db.insert(schema.reviews).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      source: "google",
      reviewedOn: "2026-11-30",
      rating: 5,
      author: `Client ${n}`,
      text: `Repas parfait numéro ${n}, service souriant et plats généreux, nous reviendrons !`,
      fingerprint: `ph-${n}`,
      createdBy: A.userId,
      createdAt: new Date(T.getTime() - 3_600_000),
    });
  }
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});

const byDay = async () => await db.select().from(G).where(eq(G.establishmentId, est)).orderBy(asc(G.scheduledFor));

describe("photos des actualités Google", () => {
  it("rotation sans doublon : sujet « photo » d'abord, photo sans titre en texte général (v0.374), images jointes, WebP converti, trop petite et produit écartés", async () => {
    await saveGooglePostSettings(A.ctx, est, SETTINGS, T);
    for (const day of ["2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"])
      expect(await generateGooglePostDrafts(runOn(day))).toBe(1);
    const p = await byDay();
    expect(p.map((x) => x.source)).toEqual(["photo", "avis", "photo", "avis"]);
    // PNG à points transparents possibles : posé sur fond blanc, donc en JPEG.
    expect(p[0]).toMatchObject({ photoMediaId: ids.burger, sourceKey: ids.burger, imageMime: "image/jpeg" });
    expect(p[0]!.summary).toMatch(
      /^🍔 Burger maison(?: : à découvrir dès maintenant|, à savourer|, à partager ou à garder pour vous,) au Patio/,
    );
    expect(p[2]!.summary).toMatch(/^📸 /); // photo au nom de fichier : texte général, jamais « IMG_… »
    expect(p.map((x) => x.summary).join(" ")).not.toMatch(/IMG|unnamed/i);
    expect(p[1]).toMatchObject({ photoMediaId: ids.img1, imageMime: "image/jpeg" });
    expect(p[2]).toMatchObject({ photoMediaId: ids.img2, imageMime: "image/jpeg" }); // WebP → JPEG
    expect(p[2]!.image!.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    // Toutes utilisées (la mini photo est trop petite pour Google) : on reprend la plus anciennement publiée.
    expect(p[3]!.photoMediaId).toBe(ids.burger);
    expect(p.some((x) => x.photoMediaId === ids.produit || x.photoMediaId === ids.mini)).toBe(false);
    const [m] = await db.select().from(M).where(eq(M.id, ids.burger!));
    expect(m!.usedCount).toBe(2);
  });

  it("page « Mes photos » : ordre de passage, compte des utilisations, titre de fichier = image seulement, produit absent", async () => {
    const lib = await googlePhotoLibrary(A.ctx, est);
    expect(lib.photos.map((x) => x.id)).not.toContain(ids.produit);
    const burger = lib.photos.find((x) => x.id === ids.burger)!;
    expect(burger).toMatchObject({ posts: 2, subject: "Burger maison" });
    expect(lib.photos.find((x) => x.id === ids.img1)!.subject).toBeNull();
    expect(lib.photos[0]).toMatchObject({ id: ids.mini, unusable: true, rank: null }); // jamais utilisée mais trop petite : signalée
    expect(lib.photos.find((x) => x.rank === 1)!.id).toBe(ids.img1); // la plus anciennement publiée passe ensuite
    expect(lib.unused).toBe(1);
  });

  it("page « Mes photos » : au-delà de 200 photos, la dernière ajoutée est lue et comptée", async () => {
    const before = await googlePhotoLibrary(A.ctx, est);
    const data = Buffer.from("x");
    const rows = Array.from({ length: 230 }, (_, i) => ({
      organizationId: A.org.id,
      establishmentId: est,
      title: `Volume ${i}`,
      source: "upload" as const,
      mime: "image/jpeg",
      data,
      size: 1,
      sha256: `volume-${i}`,
      createdAt: new Date(Date.UTC(2030, 0, 1, 0, i)),
    }));
    const added = await db.insert(M).values(rows).returning({ id: M.id });
    try {
      const lib = await googlePhotoLibrary(A.ctx, est);
      expect(lib.photos).toHaveLength(before.photos.length + 230);
      expect(lib.unused).toBe(before.unused + 230);
      expect(lib.photos.some((p) => p.title === "Volume 229")).toBe(true);
    } finally {
      for (const { id } of added) await db.delete(M).where(eq(M.id, id));
    }
  });

  it("actualité expirée sans être publiée : sa photo redevient libre ; photos trop petites en tête : passées", async () => {
    const kept = (await byDay()).filter((x) => x.photoMediaId === ids.img1);
    const before = await googlePhotoLibrary(A.ctx, est);
    await db.update(G).set({ status: "expire" }).where(eq(G.photoMediaId, ids.img1!));
    const [mini] = await db.select().from(M).where(eq(M.id, ids.mini!));
    const small = await db
      .insert(M)
      .values(
        Array.from({ length: 6 }, (_, i) => ({
          organizationId: A.org.id,
          establishmentId: est,
          title: `Petite ${i}`,
          source: "upload" as const,
          mime: mini!.mime,
          data: mini!.data,
          size: mini!.size,
          sha256: `petite-${i}`,
          createdAt: new Date(Date.UTC(2020, 0, 1, 0, i)),
        })),
      )
      .returning({ id: M.id });
    try {
      const lib = await googlePhotoLibrary(A.ctx, est);
      expect(lib.photos.find((x) => x.id === ids.img1)).toMatchObject({ posts: 0, lastPostAt: null });
      expect(lib.unused).toBe(before.unused + 1 + small.length);
      expect(await generateGooglePostDrafts(runOn("2026-12-06"))).toBe(1);
      const made = (await byDay()).at(-1)!;
      expect(made.photoMediaId).toBe(ids.img1);
      expect(made.image).not.toBeNull();
      await db.delete(G).where(eq(G.id, made.id));
    } finally {
      for (const { id } of small) await db.delete(M).where(eq(M.id, id));
      for (const k of kept) await db.update(G).set({ status: k.status }).where(eq(G.id, k.id));
      await db.update(schema.googlePostSettings).set({ lastGeneratedAt: null });
    }
  });

  it("réglage « Mes photos » coupé : aucune photo jointe", async () => {
    await saveGooglePostSettings(A.ctx, est, { ...SETTINGS, srcPhotos: false }, T);
    expect(await generateGooglePostDrafts(runOn("2026-12-06"))).toBe(1);
    const p = await byDay();
    expect(p.at(-1)).toMatchObject({ source: "avis", photoMediaId: null, image: null });
  });
});
