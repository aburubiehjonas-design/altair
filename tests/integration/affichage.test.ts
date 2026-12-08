import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { createCanvas } from "@napi-rs/canvas";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { PosterError, archivePoster, createPoster, duplicatePoster, exportPosterPdf, getPoster, listPosters, posterPhotos, savePoster } from "@/lib/services/posters";
import { uploadMedia } from "@/lib/services/media";
import { saveBrand } from "@/lib/services/studio";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });

async function jpeg(w: number, h: number, fmt: "jpeg" | "webp" = "jpeg") {
  const c = createCanvas(w, h);
  const g = c.getContext("2d");
  g.fillStyle = "#c0583a"; g.fillRect(0, 0, w, h);
  return new Uint8Array(await c.encode(fmt as "jpeg", 85));
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Affiches");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Affiches SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot Test", city: "Paris" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Brasserie Test" })).id;
  await saveBrand(A.ctx, est, { displayName: "Le Bistrot Test", contact: "12 rue Exemple, Paris", background: "#14213d", primary: "#fca311", text: "#ffffff", font: "moderne" });
});
afterAll(async () => { await pool.end(); });

describe("affichage : affiches", () => {
  let id: string;
  it("création depuis un événement daté : date posée sur l'affiche, bas repris de la charte", async () => {
    id = await createPoster(A.ctx, { establishmentId: est, template: "soiree_match", date: "2026-12-10", time: "21:00", format: "a3" });
    const p = await getPoster(as("viewer"), id);
    expect(p).toMatchObject({ template: "soiree_match", format: "a3", orientation: "portrait", eventDate: "2026-12-10", title: "SOIRÉE MATCH" });
    expect(p.fields.quand).toBe("Jeudi 10 décembre · 21 h");
    expect(p.fields.pied).toBe("Le Bistrot Test · 12 rue Exemple, Paris");
    await expect(createPoster(A.ctx, { establishmentId: est, template: "inconnu" })).rejects.toThrow(PosterError);
    await expect(createPoster(A.ctx, { establishmentId: est, template: "brunch", date: "10/12/2026" })).rejects.toThrow(/Date invalide/);
    await expect(createPoster(A.ctx, { establishmentId: est, template: "brunch", time: "25:00" })).rejects.toThrow(/Heure invalide/);
  });

  it("format de réseau à la création : taille libre en pixels (Google, Instagram)", async () => {
    const g = await getPoster(A.ctx, await createPoster(A.ctx, { establishmentId: est, template: "brunch", format: "google" }));
    expect(g).toMatchObject({ format: "libre", customSize: { w: 1200, h: 900, unit: "px" } });
    const s = await getPoster(A.ctx, await createPoster(A.ctx, { establishmentId: est, template: "brunch", format: "story" }));
    expect(s.customSize).toEqual({ w: 1080, h: 1920, unit: "px" });
    await archivePoster(A.ctx, g.id); await archivePoster(A.ctx, s.id);
  });

  it("modification : textes, couleurs, tailles, format ; saisie contrôlée", async () => {
    const p = await getPoster(A.ctx, id);
    await savePoster(A.ctx, id, { fields: { ...p.fields, sous_titre: "Paris – Lyon", titre: "GRAND MATCH" }, style: { ...p.style, colors: { fond: "#000000", texte: "#ffffff", accent: "#ff0000" }, sizes: { ...p.style.sizes, titre: 1.4 } }, format: "a2", orientation: "paysage" });
    const q = await getPoster(A.ctx, id);
    expect(q).toMatchObject({ title: "GRAND MATCH", format: "a2", orientation: "paysage" });
    expect(q.style.sizes.titre).toBe(1.4);
    expect(q.style.colors.fond).toBe("#000000");
    await expect(savePoster(A.ctx, id, { fields: { titre: "x".repeat(61) }, style: q.style, format: "a4", orientation: "portrait" })).rejects.toThrow(/60 caractères/);
    await expect(savePoster(A.ctx, id, { fields: q.fields, style: { ...q.style, colors: { ...q.style.colors, fond: "noir" } }, format: "a4", orientation: "portrait" })).rejects.toThrow(/Couleur invalide/);
    await expect(savePoster(A.ctx, id, { fields: q.fields, style: q.style, format: "a0", orientation: "portrait" })).rejects.toThrow(/Format invalide/);
    await expect(savePoster(as("viewer"), id, { fields: q.fields, style: q.style, format: "a4", orientation: "portrait" })).rejects.toThrow(PermissionDeniedError);
  });

  it("photo de la médiathèque (JPEG ou WebP converti) dans le PDF imprimeur", async () => {
    const m = await uploadMedia(A.ctx, { bytes: await jpeg(600, 400), title: "Salle", establishmentId: est });
    const w = await uploadMedia(A.ctx, { bytes: await jpeg(300, 300, "webp"), title: "Terrasse", establishmentId: est });
    const other = await uploadMedia(A.ctx, { bytes: await jpeg(200, 200), title: "Autre", establishmentId: est2 });
    expect((await posterPhotos(A.ctx, est)).map((x) => x.title)).toEqual(expect.arrayContaining(["Salle", "Terrasse"]));
    const p = await getPoster(A.ctx, id);
    await expect(savePoster(A.ctx, id, { fields: p.fields, style: p.style, photoMediaId: other.id, format: "a3", orientation: "portrait" })).rejects.toThrow(/Photo introuvable/);
    await savePoster(A.ctx, id, { fields: p.fields, style: { ...p.style, photo: "cadre" }, photoMediaId: m.id, format: "a3", orientation: "portrait" });
    const { bytes } = await exportPosterPdf(A.ctx, id, { format: "a3", orientation: "portrait", bleed: 3, marks: true, sheet: false });
    const doc = await PDFDocument.load(bytes);
    expect(Math.round((doc.getPage(0).getTrimBox().width * 25.4) / 72)).toBe(297);
    expect(Buffer.from(bytes).includes(Buffer.from("/DCTDecode"))).toBe(true);
    await savePoster(A.ctx, id, { fields: p.fields, style: { ...p.style, photo: "fond" }, photoMediaId: w.id, format: "a3", orientation: "portrait" });
    const v = await exportPosterPdf(as("viewer"), id, { format: "a5", orientation: "portrait", bleed: 0, marks: false, sheet: true });
    expect(Math.round((( await PDFDocument.load(v.bytes)).getPage(0).getWidth() * 25.4) / 72)).toBe(297);
  });

  it("liste, duplication, suppression, cloisonnement et journal", async () => {
    const copy = await duplicatePoster(A.ctx, id);
    expect((await getPoster(A.ctx, copy)).eventDate).toBeNull();
    const other = await createPoster(A.ctx, { establishmentId: est2, template: "brunch" });
    expect((await listPosters(A.ctx, [est])).map((r) => r.id)).toEqual([id, copy]);
    expect((await listPosters(A.ctx, [est, est2])).length).toBe(3);
    await archivePoster(A.ctx, copy);
    await expect(getPoster(A.ctx, copy)).rejects.toThrow(PosterError);
    await expect(getPoster(B.ctx, id)).rejects.toThrow(PosterError);
    await expect(listPosters(B.ctx, [est])).rejects.toThrow(PermissionDeniedError);
    await expect(createPoster(B.ctx, { establishmentId: est, template: "brunch" })).rejects.toThrow(PermissionDeniedError);
    await expect(archivePoster(as("viewer"), other)).rejects.toThrow(PermissionDeniedError);
    const actions = (await db.select({ a: schema.auditLog.action }).from(schema.auditLog).where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.entityType, "marketing_poster")))).map((r) => r.a);
    expect(actions).toEqual(expect.arrayContaining(["poster.create", "poster.update", "poster.duplicate", "poster.archive"]));
  });
});

describe("affichage v0.268 : phrase, taille libre, alignement", () => {
  it("création depuis une phrase : modèle, équipes, date, offre, taille libre et phrase gardée", async () => {
    const id = await createPoster(A.ctx, { establishmentId: est, template: "", prompt: "Soirée match Paris contre Lyon demain 21h, pinte à 5 €, fond noir, 30 x 40 cm, justifié", today: "2026-12-08" });
    const p = await getPoster(A.ctx, id);
    expect(p).toMatchObject({ template: "soiree_match", format: "libre", customSize: { w: 30, h: 40, unit: "cm" }, eventDate: "2026-12-09" });
    expect(p.prompt).toContain("Paris contre Lyon");
    expect(p.fields).toMatchObject({ quand: "Mercredi 9 décembre · 21 h", sous_titre: "Paris – Lyon", offre: "Pinte à 5 €", pied: "Le Bistrot Test · 12 rue Exemple, Paris" });
    expect(p.style).toMatchObject({ align: "justifie", colors: { fond: "#111111" } });
    const { bytes } = await exportPosterPdf(A.ctx, id, { format: "libre", orientation: "portrait", bleed: 0, marks: false, sheet: false });
    const page = (await PDFDocument.load(bytes)).getPage(0);
    expect([Math.round((page.getWidth() * 25.4) / 72), Math.round((page.getHeight() * 25.4) / 72)]).toEqual([300, 400]);
  });

  it("enregistrement : taille en pixels, modèle changé par la phrase, contrôles", async () => {
    const id = await createPoster(A.ctx, { establishmentId: est, template: "brunch" });
    const p = await getPoster(A.ctx, id);
    await savePoster(A.ctx, id, { template: "happy_hour", fields: p.fields, style: { ...p.style, align: "droite" }, format: "libre", orientation: "portrait", customSize: { w: 1080, h: 1350, unit: "px" }, prompt: "happy hour pour instagram" });
    const q = await getPoster(A.ctx, id);
    expect(q).toMatchObject({ template: "happy_hour", format: "libre", customSize: { w: 1080, h: 1350, unit: "px" }, prompt: "happy hour pour instagram", style: { align: "droite" } });
    await expect(savePoster(A.ctx, id, { fields: q.fields, style: q.style, format: "libre", orientation: "portrait", customSize: null })).rejects.toThrow(/Taille libre/);
    await expect(savePoster(A.ctx, id, { fields: q.fields, style: q.style, format: "libre", orientation: "portrait", customSize: { w: 5, h: 5, unit: "m" } })).rejects.toThrow(PosterError);
    await expect(savePoster(A.ctx, id, { fields: q.fields, style: q.style, format: "libre", orientation: "portrait", customSize: { w: 1, h: 1, unit: "cm" } })).rejects.toThrow(/Taille libre/);
    await expect(savePoster(A.ctx, id, { template: "inconnu", fields: q.fields, style: q.style, format: "a4", orientation: "portrait" })).rejects.toThrow(/Modèle/);
    // Retour à un format standard : la taille libre est effacée ; absente de la saisie, la phrase est gardée.
    await savePoster(A.ctx, id, { fields: q.fields, style: q.style, format: "a4", orientation: "portrait" });
    expect(await getPoster(A.ctx, id)).toMatchObject({ format: "a4", customSize: null, prompt: "happy hour pour instagram" });
    await expect(db.update(schema.marketingPosters).set({ format: "libre", customSize: null }).where(eq(schema.marketingPosters.id, id))).rejects.toThrow();
  });
});
