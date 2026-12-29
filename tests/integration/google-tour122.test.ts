import { createHash } from "node:crypto";
import { createCanvas } from "@napi-rs/canvas";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { generateGooglePostDrafts } from "@/lib/services/marketing/google-posts-brouillons";
import { saveGooglePostSettings } from "@/lib/services/marketing/google-posts-reglages";
import { namesAnotherPlace } from "@/lib/services/marketing/post-facts";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Tour 122 : une photo commune ou un avis qui nomme un autre restaurant du compte partait seul sur la mauvaise fiche (C21-287). */
let A: Awaited<ReturnType<typeof makeTenant>>, B: typeof A, bistrot: string, cantine: string, lille: string, or: string;
const DEBUT = new Date("2026-12-01T08:00:00Z");

const photo = async (title: string) => {
  const c = createCanvas(800, 600);
  c.getContext("2d").fillRect(0, 0, 800, 600);
  const data = Buffer.from(await c.encode("jpeg", 90));
  const [m] = await db
    .insert(schema.mediaAssets)
    .values({
      organizationId: A.org.id,
      establishmentId: null,
      title,
      source: "upload",
      mime: "image/jpeg",
      data,
      size: data.length,
      sha256: createHash("sha256").update(title).digest("hex"),
    })
    .returning({ id: schema.mediaAssets.id });
  return m!.id;
};

beforeAll(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  await resetTestDatabase();
  A = await makeTenant("Groupe fictif", "owner", ["marketing"]);
  B = await makeTenant("Voisin", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Groupe SAS" });
  const place = async (name: string) => (await createEstablishment(A.ctx, { companyId: co.id, name, city: "Lyon" })).id;
  bistrot = await place("Le Soleil");
  cantine = await place("La Cantine Bleue");
  lille = await place("Lille");
  or = await place("Le Soleil d'Or");
  const autre = await createCompany(B.ctx, { legalName: "Voisin SAS" });
  await createEstablishment(B.ctx, { companyId: autre.id, name: "Chez Voisin Fictif", city: "Lyon" });
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});

describe("texte ou photo qui nomme un autre restaurant du compte", () => {
  it.each([
    ["Terrasse de La Cantine Bleue", true],
    ["la cantine bleue, salle", true],
    ["Terrasse du Soleil", false],
    ["Salle du Soleil d'Or", true],
    ["Équipe de Lille", true],
    ["Bière de Noël", false],
    ["Coucher de soleil", false],
    ["Welsh Lille", false],
    ["Chez Voisin Fictif", false], // autre compte : jamais lu
    [null, false],
  ])("vu du Soleil : %s", async (texte, attendu) => {
    expect((await namesAnotherPlace(A.org.id, bistrot, db))(texte)).toBe(attendu);
  });
  it("vu des autres restaurants", async () => {
    expect((await namesAnotherPlace(A.org.id, or, db))("Salle du Soleil d'Or")).toBe(false);
    expect((await namesAnotherPlace(A.org.id, lille, db))("Équipe de Lille")).toBe(false);
    expect((await namesAnotherPlace(A.org.id, cantine, db))("Terrasse du Soleil")).toBe(true);
  });

  it("les actualités Google prennent la photo suivante, l'autre restaurant prend la sienne", async () => {
    const deLaCantine = await photo("Terrasse de La Cantine Bleue");
    const commune = await photo("Tarte au citron");
    for (const e of [bistrot, cantine])
      await saveGooglePostSettings(
        A.ctx,
        e,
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
        DEBUT,
      );
    for (let j = 0; j < 4; j++) await generateGooglePostDrafts(new Date(DEBUT.getTime() + j * 86_400_000));
    const G = schema.googlePosts;
    const photos = async (e: string) =>
      new Set((await db.select({ m: G.photoMediaId }).from(G).where(eq(G.establishmentId, e))).map((p) => p.m));
    expect([...(await photos(bistrot))]).toEqual([commune]);
    expect(await photos(cantine)).toContain(deLaCantine);
  });
});
