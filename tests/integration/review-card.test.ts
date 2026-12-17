/** Carte d'avis à imprimer v0.292 : réglages enregistrés par établissement, droits, logo, PDF. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveSettings } from "@/lib/services/marketing/reputation";
import { saveSeoProfile } from "@/lib/services/marketing/seo";
import {
  exportReviewCardPdf,
  getReviewCard,
  readCardLogo,
  saveCardLogo,
  saveReviewCard,
} from "@/lib/services/marketing/review-card";
import { applyCardMessage } from "@/lib/reputation/review-card";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>, est: string;
// PNG 1 × 1 transparent.
const PNG = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
    "base64",
  ),
);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("CarteAvis");
  B = await makeTenant("Autre");
  est = (
    await createEstablishment(A.ctx, {
      companyId: (await createCompany(A.ctx, { legalName: "CA SAS" })).id,
      name: "Le Patio",
      addressLine: "3 place Bellecour",
      postalCode: "69002",
      city: "Lyon",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("carte d'avis", () => {
  it("valeurs de départ : nom, adresse, téléphone et site de la fiche Référencement", async () => {
    await saveSeoProfile(A.ctx, {
      establishmentId: est,
      description: "",
      cuisines: "",
      priceRange: "",
      phone: "04 78 00 00 00",
      email: "",
      website: "https://www.lepatio-exemple.fr/",
      menuUrl: "",
      links: {},
      keywords: "",
    });
    const r = await getReviewCard(A.ctx, est);
    expect(r.saved).toBe(false);
    expect(r.card.titre).toBe("Le Patio");
    expect(r.card.infos).toMatchObject({
      adresse: "3 place Bellecour, 69002 Lyon",
      telephone: "04 78 00 00 00",
      site: "lepatio-exemple.fr",
    });
    expect(r.logo).toBeNull();
  });
  it("modifiée par message puis enregistrée, relue telle quelle", async () => {
    const r = await getReviewCard(A.ctx, est);
    const next = applyCardMessage(r.card, "fond noir et étoiles dorées", r.defaults).card;
    await saveReviewCard(A.ctx, est, next);
    const again = await getReviewCard(A.ctx, est);
    expect(again.saved).toBe(true);
    expect(again.card.colors.fond).toBe("#111111");
  });
  it("une autre organisation ne voit ni ne modifie la carte", async () => {
    await expect(getReviewCard(B.ctx, est)).rejects.toThrow();
    await expect(saveReviewCard(B.ctx, est, (await getReviewCard(A.ctx, est)).card)).rejects.toThrow();
  });
  it("réglages invalides refusés", async () => {
    const c = (await getReviewCard(A.ctx, est)).card;
    await expect(saveReviewCard(A.ctx, est, { ...c, colors: { ...c.colors, fond: "rouge" } })).rejects.toThrow(
      /Couleur/,
    );
  });
  it("logo : PNG accepté, autre fichier refusé, retrait", async () => {
    await expect(saveCardLogo(A.ctx, est, new Uint8Array([1, 2, 3]))).rejects.toThrow(/PNG, JPEG ou WebP/);
    await saveCardLogo(A.ctx, est, PNG);
    expect((await getReviewCard(A.ctx, est)).logo).toBe("carte");
    expect((await readCardLogo(A.ctx, est))?.mime).toBe("image/png");
    await saveCardLogo(A.ctx, est, "remove");
    expect(await readCardLogo(A.ctx, est)).toBeNull();
    await saveCardLogo(A.ctx, est, PNG);
  });
  it("PDF avec le QR code du lien d'avis, recto et verso, et planche A4", async () => {
    await saveSettings(A.ctx, est, { reviewUrl: "https://g.page/r/EXEMPLE/review" });
    const p = await exportReviewCardPdf(A.ctx, est, { bleed: 3, marks: true, sheet: false });
    expect(p.fileName).toBe("carte-avis-le-patio-carte.pdf");
    expect((await PDFDocument.load(p.bytes)).getPageCount()).toBe(2);
    const s = await exportReviewCardPdf(A.ctx, est, { bleed: 0, marks: false, sheet: true });
    expect(s.fileName).toMatch(/-planche\.pdf$/);
    await expect(exportReviewCardPdf(A.ctx, est, { bleed: 4, marks: false, sheet: false })).rejects.toThrow(
      /Fond perdu/,
    );
  });
});
