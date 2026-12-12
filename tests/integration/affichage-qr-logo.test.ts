import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { createCanvas } from "@napi-rs/canvas";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createPoster, exportPosterPdf, getPoster, posterLinks, posterLogo, savePoster } from "@/lib/services/posters";
import { saveBrand } from "@/lib/services/studio";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// v0.379 : QR code et logo sur les affiches. Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, bare: string;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });

async function png() {
  const c = createCanvas(120, 60);
  const g = c.getContext("2d");
  g.fillStyle = "#c42f33"; g.fillRect(0, 0, 120, 60);
  return new Uint8Array(await c.encode("png"));
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Affiches QR");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Affiches QR SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot QR", city: "Paris" })).id;
  bare = (await createEstablishment(A.ctx, { companyId: co.id, name: "Sans logo" })).id;
  await saveBrand(A.ctx, est, { displayName: "Le Bistrot QR", contact: null, background: "#14213d", primary: "#fca311", text: "#ffffff", font: "moderne" }, await png());
  await db.insert(schema.reputationSettings).values({ organizationId: A.ctx.organizationId, establishmentId: est, reviewUrl: "https://g.page/r/exemple-fictif/review" });
});
afterAll(async () => { await pool.end(); });

describe("affichage : QR code et logo", () => {
  it("liens connus de l'établissement : avis Google ; rien pour un autre restaurant", async () => {
    expect(await posterLinks(as("viewer"), est, "https://altair.test")).toEqual({ avis: "https://g.page/r/exemple-fictif/review" });
    expect(await posterLinks(A.ctx, bare, "https://altair.test")).toEqual({});
    await expect(posterLinks(B.ctx, est)).rejects.toThrow();
  });

  it("logo : celui de la charte, cloisonné par organisation", async () => {
    expect((await posterLogo(A.ctx, est))?.mime).toBe("image/png");
    expect(await posterLogo(A.ctx, bare)).toBeNull();
    await expect(posterLogo(B.ctx, est)).rejects.toThrow();
  });

  it("modèle « avis » : QR code de l'avis Google et logo posés d'office", async () => {
    const p = await getPoster(A.ctx, await createPoster(A.ctx, { establishmentId: est, template: "avis" }));
    expect(p.style.qr).toEqual({ cible: "avis", url: "https://g.page/r/exemple-fictif/review" });
    expect(p.style.logo).toBe(true);
    const q = await getPoster(A.ctx, await createPoster(A.ctx, { establishmentId: bare, template: "avis" }));
    expect(q.style.qr).toBeUndefined();
    expect(q.style.logo).toBeUndefined();
  });

  it("le PDF contient le QR code et le logo ; un lien invalide est refusé", async () => {
    const id = await createPoster(A.ctx, { establishmentId: est, template: "wifi" });
    const p = await getPoster(A.ctx, id);
    expect(p.style.qr?.cible).toBe("wifi");
    await savePoster(A.ctx, id, { fields: { ...p.fields, lignes: "Réseau | Bistrot-Invites\nMot de passe | soleil2026" }, style: p.style, format: "a5", orientation: "portrait" });
    const { bytes } = await exportPosterPdf(A.ctx, id, { format: "a5", orientation: "portrait", bleed: 3, marks: true, sheet: false });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    const without = await exportPosterPdf(A.ctx, await createPoster(A.ctx, { establishmentId: bare, template: "horaires" }), { format: "a5", orientation: "portrait", bleed: 3, marks: true, sheet: false });
    expect(bytes.length).toBeGreaterThan(without.bytes.length);
    await expect(savePoster(A.ctx, id, { fields: p.fields, style: { ...p.style, qr: { cible: "lien", url: "javascript:alert(1)" } }, format: "a5", orientation: "portrait" })).rejects.toThrow(/Lien invalide/);
    await expect(savePoster(as("viewer"), id, { fields: p.fields, style: p.style, format: "a5", orientation: "portrait" })).rejects.toThrow(PermissionDeniedError);
  });
});
