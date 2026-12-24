import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNotNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { setItemPhoto } from "@/lib/services/marketing/media";
import { applyPhotoLot, planPhotoLot } from "@/lib/services/purchasing/product-photo-lot";
import { testPng } from "../fixtures/png";
import { makeTenant, resetTestDatabase } from "./helpers";

// Produits et images fictifs (aucune donnée réelle).
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
const ids: Record<string, string> = {};
const photoOf = async (itemId: string) =>
  (
    await db
      .select({ id: schema.mediaAssets.id, tags: schema.mediaAssets.tags })
      .from(schema.mediaAssets)
      .where(eq(schema.mediaAssets.itemId, itemId))
  )[0] ?? null;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Bistrot");
  B = await makeTenant("Brasserie");
  for (const name of ["Carottes jaunes", "Basilic", "Aneth"]) {
    const [r] = await db
      .insert(schema.purchaseItems)
      .values({ organizationId: A.org.id, name, unit: "kg", category: "food" })
      .returning();
    ids[name] = r!.id;
  }
  await db
    .insert(schema.purchaseItems)
    .values({ organizationId: B.org.id, name: "Aneth", unit: "kg", category: "food" });
  await setItemPhoto(A.ctx, ids["Basilic"]!, testPng(30, 30)); // photo mise par le restaurant
});
afterAll(async () => {
  await pool.end();
});

describe("photos de produits en lot (v0.353)", () => {
  const all = [
    "LOT/legumes/carotte-jaune.webp",
    "LOT/legumes/basilic.webp",
    "LOT/legumes/aneth.webp",
    "LOT/legumes/radis.webp",
  ];
  const imgs = all.map((file, i) => ({ file, bytes: testPng(40 + i, 40) }));

  it("aperçu : produit du restaurant seulement, photo du restaurant gardée", async () => {
    const plan = await planPhotoLot(A.ctx, all, false);
    expect(plan.map((m) => m.status)).toEqual(["place", "photo_restaurant", "place", "aucun_produit"]);
    await expect(planPhotoLot({ ...A.ctx, role: "viewer" }, all, false)).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("pose les images sur les bons produits, sans toucher la photo du restaurant ni l'autre organisation", async () => {
    const own = await photoOf(ids["Basilic"]!);
    const r = await applyPhotoLot(A.ctx, { allFiles: all, images: imgs, replaceOwn: false });
    expect(r.placed.map((p) => p.itemName).sort()).toEqual(["Aneth", "Carottes jaunes"]);
    expect((await photoOf(ids["Carottes jaunes"]!))!.tags).toContain("photo en lot");
    expect((await photoOf(ids["Basilic"]!))!.id).toBe(own!.id);
    const other = await db
      .select()
      .from(schema.mediaAssets)
      .where(and(eq(schema.mediaAssets.organizationId, B.org.id), isNotNull(schema.mediaAssets.itemId)));
    expect(other).toHaveLength(0);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "product.photo_lot")));
    expect(audit).toHaveLength(2);
  });

  it("un nouveau lot remplace la photo d'un lot précédent ; la photo du restaurant seulement sur demande", async () => {
    const again = all.map((file, i) => ({ file, bytes: testPng(60 + i, 40) }));
    expect((await planPhotoLot(A.ctx, all, false))[2]).toMatchObject({ status: "place", replaces: "lot" });
    const r = await applyPhotoLot(A.ctx, { allFiles: all, images: again, replaceOwn: true });
    expect(r.placed).toHaveLength(3);
    expect((await photoOf(ids["Basilic"]!))!.tags).toContain("photo en lot");
  });
  it("choix à la main (Changer, Ne pas poser) ; jamais deux images pour un produit ni la même image reposée (v0.358)", async () => {
    const [extra] = await db
      .insert(schema.purchaseItems)
      .values({ organizationId: A.org.id, name: "Radis rose", unit: "botte", category: "food" })
      .returning();
    const one = { file: "LOT/x/radis.webp", bytes: testPng(90, 40) };
    const two = { file: "LOT/x/radis-2.webp", bytes: testPng(91, 40) };
    const files = [one.file, two.file];
    // Deux images choisies pour le même produit : seule la première est posée.
    let r = await applyPhotoLot(A.ctx, {
      allFiles: files,
      images: [one, two],
      replaceOwn: false,
      overrides: { [one.file]: extra!.id, [two.file]: extra!.id },
    });
    expect(r.placed.map((p) => p.file)).toEqual([one.file]);
    // La même image reposée : rien ne change.
    r = await applyPhotoLot(A.ctx, {
      allFiles: [one.file],
      images: [one],
      replaceOwn: false,
      overrides: { [one.file]: extra!.id },
    });
    expect([r.placed.length, r.skipped]).toEqual([0, [one.file]]);
    // Cette image ne quitte pas le radis pour un autre produit.
    r = await applyPhotoLot(A.ctx, {
      allFiles: [one.file],
      images: [one],
      replaceOwn: false,
      overrides: { [one.file]: ids["Aneth"]! },
    });
    expect(r.failed[0]!.reason).toMatch(/déjà la photo de « Radis rose »/);
    // « Ne pas poser » : rien.
    r = await applyPhotoLot(A.ctx, {
      allFiles: [two.file],
      images: [two],
      replaceOwn: false,
      overrides: { [two.file]: "skip" },
    });
    expect(r.placed).toHaveLength(0);
    // Produit d'une autre organisation : refusé.
    const [foreign] = await db
      .select()
      .from(schema.purchaseItems)
      .where(eq(schema.purchaseItems.organizationId, B.org.id));
    r = await applyPhotoLot(A.ctx, {
      allFiles: [two.file],
      images: [two],
      replaceOwn: false,
      overrides: { [two.file]: foreign!.id },
    });
    expect(r.failed[0]!.reason).toMatch(/^Produit introuvable\. Rechargez la page/);
  });
});
