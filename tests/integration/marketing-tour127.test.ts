/**
 * Appli MARKETING, tour 127 : une actualité Google écrite à la main peut porter une photo de la photothèque. Google n'est
 * jamais appelé.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { createCanvas } from "@napi-rs/canvas";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { setMediaArchived, uploadMedia } from "@/lib/services/marketing/media";
import {
  cancelGooglePost,
  createGooglePost,
  getGooglePost,
  updateGooglePost,
} from "@/lib/services/marketing/google-posts";
import {
  googlePhotoLibrary,
  googlePostPhotos,
  readPublicGooglePostImage,
} from "@/lib/services/marketing/google-posts-visuels";
import { versionActualite } from "@/lib/marketing/version-vue";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = new Date("2026-12-01T08:00:00Z");
const text = (summary: string, photoId?: string) => ({
  topicType: "STANDARD",
  summary,
  ctaType: "CALL",
  scheduledFor: "2026-12-02T10:00",
  photoId,
});
const picture = async (color: string, size = 400) => {
  const c = createCanvas(size, size);
  const g = c.getContext("2d");
  g.fillStyle = color;
  g.fillRect(0, 0, size, size);
  return new Uint8Array(await c.encode("png"));
};
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, burger: string, mini: string, other: string;

beforeAll(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  await resetTestDatabase();
  A = await makeTenant("Photo à la main");
  B = await makeTenant("Voisin");
  const companyId = (await createCompany(A.ctx, { legalName: "Photos SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId, name: "Le Patio" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId, name: "La Cour" })).id;
  const add = async (title: string, color: string, size: number, establishmentId: string) =>
    (await uploadMedia(A.ctx, { bytes: await picture(color, size), title, establishmentId })).id;
  burger = await add("Burger maison", "#c0392b", 400, est);
  mini = await add("Mini photo", "#8e44ad", 100, est);
  other = await add("Cour fleurie", "#27ae60", 400, est2);
  await db
    .update(schema.mediaAssets)
    .set({ createdAt: new Date("2020-01-01T00:00:00Z") })
    .where(eq(schema.mediaAssets.id, burger));
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});

describe("photo d'une actualité écrite à la main", () => {
  it("propose les photos du restaurant, la photo demandée même ancienne", async () => {
    expect((await googlePostPhotos(A.ctx, est)).photos.map((p) => p.title)).toEqual(["Mini photo", "Burger maison"]);
    expect((await googlePostPhotos(A.ctx, est, burger)).photos[0]!.id).toBe(burger);
    await expect(googlePostPhotos(B.ctx, est)).rejects.toThrow();
  });

  it("enregistre la photo avec le texte : Google la lit, elle compte comme utilisée, et se reprend", async () => {
    const id = await createGooglePost(A.ctx, est, text("Le burger maison revient ce midi.", burger), T);
    const p = await getGooglePost(A.ctx, id);
    expect(p).toMatchObject({ hasImage: true, photoMediaId: burger, status: "planifie" });
    expect((await readPublicGooglePostImage(p.publicToken))!.mime).toMatch(/^image\/(png|jpeg)$/);
    expect((await googlePhotoLibrary(A.ctx, est)).photos.find((x) => x.id === burger)!.posts).toBe(1);
    await cancelGooglePost(A.ctx, id, T);
    expect(await readPublicGooglePostImage(p.publicToken)).toBeNull();
    expect((await getGooglePost(A.ctx, id)).photoMediaId).toBe(burger);
  });

  it("la photo d'une actualité prévue se change et s'enlève ; un collègue qui l'a changée entre-temps n'est pas écrasé (tour 130)", async () => {
    const id = await createGooglePost(A.ctx, est, text("Terrasse ouverte demain midi.", burger), T);
    const read = () => getGooglePost(A.ctx, id);
    const vue = versionActualite(await read());
    const save = (photoId: string | undefined, v = "") =>
      updateGooglePost(A.ctx, id, text("Terrasse ouverte demain midi.", photoId), T, undefined, v || undefined);
    await save(undefined);
    expect((await read()).photoMediaId).toBe(burger);
    await expect(save(mini)).rejects.toThrow(/trop petite/);
    expect((await read()).photoMediaId).toBe(burger);
    await save("");
    expect(await read()).toMatchObject({ photoMediaId: null, hasImage: false, status: "planifie" });
    await expect(save(mini, vue)).rejects.toThrow(/modifié par quelqu'un d'autre/);
    // Même enregistrement renvoyé après une coupure : déjà fait, sans erreur.
    await save("", vue);
    await save(burger, versionActualite(await read()));
    expect(await read()).toMatchObject({ photoMediaId: burger, hasImage: true });
    await cancelGooglePost(A.ctx, id, T);
  });

  it("sans photo : rien ne change ; photo trop petite, d'un autre restaurant ou retirée : refusée, rien d'enregistré", async () => {
    const id = await createGooglePost(A.ctx, est, text("Sans image, comme avant."), T);
    expect(await getGooglePost(A.ctx, id)).toMatchObject({ hasImage: false, photoMediaId: null });
    await expect(createGooglePost(A.ctx, est, text("Photo trop petite.", mini), T)).rejects.toThrow(/trop petite/);
    await expect(createGooglePost(A.ctx, est, text("Photo d'ailleurs.", other), T)).rejects.toThrow(/plus disponible/);
    await expect(createGooglePost(A.ctx, est, text("Identifiant abîmé.", "x"), T)).rejects.toThrow(/plus disponible/);
    await setMediaArchived(A.ctx, burger, true);
    await expect(createGooglePost(A.ctx, est, text("Photo retirée.", burger), T)).rejects.toThrow(/plus disponible/);
    const G = schema.googlePosts;
    expect(
      await db
        .select({ id: G.id })
        .from(G)
        .where(and(eq(G.establishmentId, est), eq(G.status, "planifie"))),
    ).toHaveLength(1);
  });
});
