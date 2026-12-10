import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { createCanvas } from "@napi-rs/canvas";
import { db, pool, schema } from "@/lib/db/pool";
import { PlatformAccessError, PlatformActionError } from "@/lib/services/platform";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import {
  addBackground, archiveBackground, backgroundsFor, listBackgroundsAdmin, readBackground, readBackgroundAdmin, setEstablishmentStyle, updateBackground,
} from "@/lib/services/poster-backgrounds";
import { PosterError, createPoster, exportPosterPdf, getPoster, savePoster } from "@/lib/services/posters";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let ADMIN: Awaited<ReturnType<typeof makeTenant>>, A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let gastro: string, fastfood: string, other: string;

async function image(w: number, h: number) {
  const c = createCanvas(w, h);
  const g = c.getContext("2d");
  g.fillStyle = "#5a0f1f"; g.fillRect(0, 0, w, h);
  return new Uint8Array(await c.encode("jpeg", 85));
}

beforeAll(async () => {
  await resetTestDatabase();
  ADMIN = await makeTenant("Altair");
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, ADMIN.userId));
  A = await makeTenant("Groupe A");
  B = await makeTenant("Groupe B");
  const co = await createCompany(A.ctx, { legalName: "A SAS" });
  gastro = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Table Test" })).id;
  fastfood = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Snack Test" })).id;
  const coB = await createCompany(B.ctx, { legalName: "B SAS" });
  other = (await createEstablishment(B.ctx, { companyId: coB.id, name: "La Brasserie Test" })).id;
});
afterAll(async () => { await pool.end(); });

describe("fonds d'affiche partagés (v0.270)", () => {
  let tous: string, types: string, cible: string;
  it("Admin ALTAIR : type de restaurant, dépôt de fonds par événement et destinataires ; personne d'autre", async () => {
    await setEstablishmentStyle(ADMIN.userId, { establishmentId: gastro, style: "gastronomique" });
    await setEstablishmentStyle(ADMIN.userId, { establishmentId: fastfood, style: "fast_food" });
    await expect(setEstablishmentStyle(ADMIN.userId, { establishmentId: other, style: "palace" })).rejects.toThrow(PlatformActionError);
    await expect(setEstablishmentStyle(A.userId, { establishmentId: gastro, style: "brasserie" })).rejects.toThrow(PlatformAccessError);
    tous = (await addBackground(ADMIN.userId, { bytes: await image(1200, 1600), theme: "saint_valentin", title: "Cœurs", audience: "tous" })).id;
    types = (await addBackground(ADMIN.userId, { bytes: await image(800, 1000), theme: "saint_valentin", audience: "types", styles: ["gastronomique"] })).id;
    cible = (await addBackground(ADMIN.userId, { bytes: await image(600, 600), theme: "tous", audience: "restaurants", establishmentIds: [other] })).id;
    await expect(addBackground(ADMIN.userId, { bytes: await image(10, 10), theme: "inconnu", audience: "tous" })).rejects.toThrow(/Événement/);
    await expect(addBackground(ADMIN.userId, { bytes: await image(10, 10), theme: "brunch", audience: "types", styles: [] })).rejects.toThrow(/type de restaurant/);
    await expect(addBackground(ADMIN.userId, { bytes: new TextEncoder().encode("pas une image"), theme: "brunch", audience: "tous" })).rejects.toThrow(/JPEG/);
    await expect(addBackground(A.userId, { bytes: await image(10, 10), theme: "brunch", audience: "tous" })).rejects.toThrow(PlatformAccessError);
    const lib = await listBackgroundsAdmin(ADMIN.userId);
    expect(lib.items.map((i) => i.title)).toEqual(expect.arrayContaining(["Cœurs", "Saint-Valentin"]));
    expect(lib.items.find((i) => i.id === tous)).toMatchObject({ width: 1200, height: 1600 });
    expect(lib.establishments.find((e) => e.id === gastro)?.style).toBe("gastronomique");
    const mini = await readBackgroundAdmin(ADMIN.userId, tous, true);
    expect(mini.mime).toBe("image/jpeg");
    expect(mini.data.length).toBeLessThan((await readBackgroundAdmin(ADMIN.userId, tous, false)).data.length);
  });

  it("chaque restaurant ne voit que ses fonds : tous, son type, ou nommément", async () => {
    expect((await backgroundsFor(A.ctx, gastro)).map((b) => b.id).sort()).toEqual([tous, types].sort());
    expect((await backgroundsFor(A.ctx, fastfood)).map((b) => b.id)).toEqual([tous]);
    expect((await backgroundsFor(B.ctx, other)).map((b) => b.id).sort()).toEqual([tous, cible].sort());
    await expect(readBackground(A.ctx, fastfood, types, false)).rejects.toThrow();
    expect((await readBackground(A.ctx, gastro, types, true)).mime).toBe("image/jpeg");
    await expect(backgroundsFor(B.ctx, gastro)).rejects.toThrow(PermissionDeniedError);
    // L'admin change les destinataires : le fast-food le reçoit aussi.
    await updateBackground(ADMIN.userId, { id: types, title: "Bougies", theme: "saint_valentin", audience: "types", styles: ["gastronomique", "fast_food"] });
    expect((await backgroundsFor(A.ctx, fastfood)).map((b) => b.id).sort()).toEqual([tous, types].sort());
  });

  it("affiche sur un fond : enregistré, contrôlé, dans le PDF, gardé après retrait du fond", async () => {
    const id = await createPoster(A.ctx, { establishmentId: gastro, template: "saint_valentin" });
    const p = await getPoster(A.ctx, id);
    await expect(savePoster(A.ctx, id, { fields: p.fields, style: p.style, format: "a4", orientation: "portrait", backgroundId: cible })).rejects.toThrow(PosterError);
    await savePoster(A.ctx, id, { fields: p.fields, style: { ...p.style, voile: 0.4, positions: { titre: { x: 0.1, y: -0.05 } } }, format: "a4", orientation: "portrait", backgroundId: types });
    const q = await getPoster(A.ctx, id);
    expect(q).toMatchObject({ backgroundId: types, style: { voile: 0.4, positions: { titre: { x: 0.1, y: -0.05 } } } });
    const { bytes } = await exportPosterPdf(A.ctx, id, { format: "a4", orientation: "portrait", bleed: 3, marks: true, sheet: false });
    expect(Buffer.from(bytes).includes(Buffer.from("/DCTDecode"))).toBe(true);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
    await archiveBackground(ADMIN.userId, types);
    expect((await backgroundsFor(A.ctx, gastro)).map((b) => b.id)).toEqual([tous]);
    // L'affiche faite garde son fond (lisible et dans le PDF) ; un nouveau choix de ce fond est refusé.
    expect((await readBackground(A.ctx, gastro, types, false)).data.length).toBeGreaterThan(0);
    await savePoster(A.ctx, id, { fields: q.fields, style: q.style, format: "a3", orientation: "portrait" });
    expect((await getPoster(A.ctx, id)).backgroundId).toBe(types);
    const id2 = await createPoster(A.ctx, { establishmentId: gastro, template: "brunch" });
    const p2 = await getPoster(A.ctx, id2);
    await expect(savePoster(A.ctx, id2, { fields: p2.fields, style: p2.style, format: "a4", orientation: "portrait", backgroundId: types })).rejects.toThrow(PosterError);
    const audit = await db.select({ a: schema.auditLog.action }).from(schema.auditLog).where(and(eq(schema.auditLog.userId, ADMIN.userId), eq(schema.auditLog.entityType, "poster_background")));
    expect(audit.map((r) => r.a)).toEqual(expect.arrayContaining(["platform.poster_background_add", "platform.poster_background_update", "platform.poster_background_archive"]));
  });

  it("v0.308 : un modèle choisi depuis sa vignette part avec le fond de sa catégorie ; fond d'un autre restaurant refusé", async () => {
    const id = await createPoster(A.ctx, { establishmentId: gastro, template: "saint_valentin", backgroundId: tous });
    expect((await getPoster(A.ctx, id)).backgroundId).toBe(tous);
    expect((await getPoster(A.ctx, await createPoster(A.ctx, { establishmentId: gastro, template: "brunch", backgroundId: "" }))).backgroundId).toBeNull();
    await expect(createPoster(A.ctx, { establishmentId: gastro, template: "saint_valentin", backgroundId: cible })).rejects.toThrow(PosterError);
  });
});
