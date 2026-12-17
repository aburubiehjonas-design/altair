import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  StudioError,
  deleteVisual,
  duplicateVisual,
  getBrand,
  getVisual,
  listVisuals,
  readStudioLogo,
  readStudioPhoto,
  saveBrand,
  saveVisual,
  studioSources,
} from "@/lib/services/marketing/studio";
import { addReview } from "@/lib/services/marketing/reputation";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string;
const TODAY = "2026-11-29";
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Studio");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Studio SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Soleil Test", city: "Paris" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Lune Test" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("studio : charte graphique", () => {
  it("valeurs par défaut, enregistrement, logo, droits et cloisonnement", async () => {
    const d = await getBrand(as("viewer"), est);
    expect(d).toMatchObject({
      configured: false,
      name: "Le Soleil Test",
      contact: "Paris",
      font: "classique",
      hasLogo: false,
    });
    await saveBrand(
      A.ctx,
      est,
      {
        displayName: "Le Soleil d'Or",
        handle: "@lesoleildor",
        contact: "Paris 11e",
        background: "#14213D",
        primary: "#fca311",
        text: "#ffffff",
        font: "elegant",
      },
      PNG,
    );
    const b = await getBrand(A.ctx, est);
    expect(b).toMatchObject({
      configured: true,
      name: "Le Soleil d'Or",
      handle: "lesoleildor",
      background: "#14213d",
      font: "elegant",
      hasLogo: true,
    });
    expect((await readStudioLogo(A.ctx, est)).mime).toBe("image/png");
    await saveBrand(A.ctx, est, {
      displayName: "",
      handle: "",
      contact: "",
      background: "#14213d",
      primary: "#fca311",
      text: "#ffffff",
      font: "moderne",
    });
    expect(await getBrand(A.ctx, est)).toMatchObject({
      name: "Le Soleil Test",
      handle: null,
      contact: null,
      hasLogo: true,
      font: "moderne",
    });
    await saveBrand(
      A.ctx,
      est,
      { background: "#14213d", primary: "#fca311", text: "#ffffff", font: "moderne" },
      "remove",
    );
    expect((await getBrand(A.ctx, est)).hasLogo).toBe(false);
    await expect(
      saveBrand(A.ctx, est, { background: "bleu", primary: "#fca311", text: "#ffffff", font: "moderne" }),
    ).rejects.toThrow(/Couleur de fond invalide/);
    await expect(
      saveBrand(A.ctx, est, { background: "#14213d", primary: "#fca311", text: "#ffffff", font: "comic" }),
    ).rejects.toThrow(/Police invalide/);
    await expect(
      saveBrand(A.ctx, est, {
        handle: "a b",
        background: "#14213d",
        primary: "#fca311",
        text: "#ffffff",
        font: "moderne",
      }),
    ).rejects.toThrow(/Instagram/);
    await expect(
      saveBrand(
        A.ctx,
        est,
        { background: "#14213d", primary: "#fca311", text: "#ffffff", font: "moderne" },
        new Uint8Array([1, 2, 3]),
      ),
    ).rejects.toThrow(StudioError);
    await expect(
      saveBrand(as("viewer"), est, { background: "#14213d", primary: "#fca311", text: "#ffffff", font: "moderne" }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(getBrand(B.ctx, est)).rejects.toThrow(PermissionDeniedError);
    await expect(readStudioLogo(A.ctx, est)).rejects.toThrow(StudioError);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "studio.brand_save")));
    expect(audit).toHaveLength(3);
  });
});

describe("studio : visuels", () => {
  let id: string;
  it("création avec photo, modification, contenu validé selon le modèle", async () => {
    id = await saveVisual(A.ctx, {
      establishmentId: est,
      template: "plat",
      format: "carre",
      content: { name: "Tartare de bœuf", price: "19,50", description: "Frites maison" },
      photo: JPG,
    });
    const v = await getVisual(as("viewer"), id);
    expect(v).toMatchObject({
      template: "plat",
      format: "carre",
      title: "Tartare de bœuf",
      hasPhoto: true,
      caption: null,
    });
    expect(v.content).toMatchObject({ name: "Tartare de bœuf", price: "19.50" });
    expect((await readStudioPhoto(A.ctx, id)).mime).toBe("image/jpeg");
    await saveVisual(A.ctx, {
      id,
      establishmentId: est,
      template: "plat",
      format: "story",
      content: { name: "Tartare au couteau" },
      caption: "Ma légende",
    });
    expect(await getVisual(A.ctx, id)).toMatchObject({
      format: "story",
      title: "Tartare au couteau",
      caption: "Ma légende",
      hasPhoto: true,
    });
    await saveVisual(A.ctx, {
      id,
      establishmentId: est,
      template: "plat",
      format: "story",
      content: { name: "Tartare au couteau" },
      photo: "remove",
    });
    expect((await getVisual(A.ctx, id)).hasPhoto).toBe(false);
    await expect(
      saveVisual(A.ctx, { id, establishmentId: est, template: "avis", format: "story", content: { text: "x" } }),
    ).rejects.toThrow(/modèle/);
    await expect(
      saveVisual(A.ctx, { id, establishmentId: est2, template: "plat", format: "story", content: {} }),
    ).rejects.toThrow(/autre établissement/);
    await expect(
      saveVisual(A.ctx, { establishmentId: est, template: "affiche", format: "carre", content: {} }),
    ).rejects.toThrow(/Modèle invalide/);
    await expect(
      saveVisual(A.ctx, { establishmentId: est, template: "plat", format: "a4", content: {} }),
    ).rejects.toThrow(/Format invalide/);
    await expect(
      saveVisual(A.ctx, { establishmentId: est, template: "plat", format: "carre", content: { price: "abc" } }),
    ).rejects.toThrow(/Prix invalide/);
    await expect(
      saveVisual(A.ctx, {
        establishmentId: est,
        template: "avis",
        format: "carre",
        content: { text: "Top" },
        photo: JPG,
      }),
    ).rejects.toThrow(/photo/);
    await expect(
      saveVisual(A.ctx, {
        establishmentId: est,
        template: "plat",
        format: "carre",
        content: {},
        photo: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
      }),
    ).rejects.toThrow(/JPEG, PNG ou WebP/);
  });
  it("droits, cloisonnement, périmètre de l'établissement", async () => {
    await expect(
      saveVisual(as("viewer"), { establishmentId: est, template: "plat", format: "carre", content: {} }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      saveVisual(B.ctx, { establishmentId: est, template: "plat", format: "carre", content: {} }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(getVisual(B.ctx, id)).rejects.toThrow(StudioError);
    await expect(readStudioPhoto(B.ctx, id)).rejects.toThrow(StudioError);
    const restricted: AccessContext = { ...A.ctx, role: "manager", establishmentIds: [est2] };
    await expect(getVisual(restricted, id)).rejects.toThrow(PermissionDeniedError);
    await expect(listVisuals(restricted, [est])).rejects.toThrow(PermissionDeniedError);
    expect(await listVisuals(restricted, [est2])).toEqual([]);
  });
  it("copie, liste, suppression tracée", async () => {
    const copy = await duplicateVisual(A.ctx, id);
    expect(await getVisual(A.ctx, copy)).toMatchObject({
      title: "Tartare au couteau (copie)",
      format: "story",
      template: "plat",
    });
    expect((await listVisuals(A.ctx, [est, est2])).map((r) => r.id)).toEqual([copy, id]);
    await deleteVisual(A.ctx, copy);
    await expect(getVisual(A.ctx, copy)).rejects.toThrow(StudioError);
    await expect(deleteVisual(as("viewer"), id)).rejects.toThrow(PermissionDeniedError);
    const actions = (
      await db
        .select({ a: schema.auditLog.action })
        .from(schema.auditLog)
        .where(eq(schema.auditLog.organizationId, A.org.id))
    ).map((r) => r.a);
    expect(actions).toEqual(
      expect.arrayContaining([
        "studio.visual_create",
        "studio.visual_update",
        "studio.visual_duplicate",
        "studio.visual_delete",
      ]),
    );
  });
  it("sources : fiches techniques avec prix arrondi, avis 4-5 ★ récents de l'établissement, selon les droits", async () => {
    await db.insert(schema.recipes).values({
      organizationId: A.org.id,
      name: "Joue de bœuf",
      course: "plat",
      sellingPriceTtc: "21.5000",
      createdBy: A.ctx.userId,
    });
    await addReview(
      A.ctx,
      {
        establishmentId: est,
        source: "google",
        reviewedOn: "2026-11-20",
        rating: 5,
        author: "Marie Dupont",
        text: "Excellent !",
      },
      TODAY,
    );
    await addReview(
      A.ctx,
      { establishmentId: est, source: "google", reviewedOn: "2026-11-21", rating: 2, author: "Paul", text: "Bof" },
      TODAY,
    );
    await addReview(
      A.ctx,
      { establishmentId: est2, source: "google", reviewedOn: "2026-11-21", rating: 5, author: "Luc", text: "Ailleurs" },
      TODAY,
    );
    const s = await studioSources(A.ctx, est, TODAY);
    expect(s.recipes).toEqual([expect.objectContaining({ name: "Joue de bœuf", priceTtc: "21.50" })]);
    expect(s.reviews.map((r) => r.author)).toEqual(["Marie Dupont"]);
    expect(s.reviews[0]!.sourceLabel).toBe("Google");
    await expect(studioSources(B.ctx, est, TODAY)).rejects.toThrow(PermissionDeniedError);
  });
});
