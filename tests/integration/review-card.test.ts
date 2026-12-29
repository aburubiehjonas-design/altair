/** Carte d'avis à imprimer v0.292 : réglages enregistrés par établissement, droits, logo, PDF. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { getSettings, saveSettings } from "@/lib/services/marketing/reputation-reglages";
import { saveSeoProfile } from "@/lib/services/marketing/seo";
import {
  exportReviewCardPdf,
  getReviewCard,
  readCardLogo,
  saveCardLogo,
  saveReviewCard,
} from "@/lib/services/marketing/review-card";
import { savePlatform } from "@/lib/services/marketing/review-platforms";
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
  it("deux personnes sur la même carte : chacune garde ses changements", async () => {
    const vue = await getReviewCard(A.ctx, est);
    const un = applyCardMessage(vue.card, "enlève les étoiles", vue.defaults).card;
    const deux = applyCardMessage(vue.card, "Horaires : 12 h à 22 h", vue.defaults).card;
    await saveReviewCard(A.ctx, est, un, db, vue.card);
    const rendue = await saveReviewCard(A.ctx, est, deux, db, vue.card);
    expect(rendue).toMatchObject({ stars: false, infos: { horaires: "12 h à 22 h" } });
    expect((await getReviewCard(A.ctx, est)).card).toEqual(rendue);
    // Page restée ouverte avant ce changement (sans la carte de départ) : la carte entière, comme avant.
    await saveReviewCard(A.ctx, est, vue.card);
    expect((await getReviewCard(A.ctx, est)).card).toEqual(vue.card);
  });
  it("nouveau numéro sur la fiche : la carte le reprend, sauf si elle a le sien ou s'il a été retiré", async () => {
    const e = (
      await createEstablishment(A.ctx, {
        companyId: (await createCompany(A.ctx, { legalName: "CN SAS" })).id,
        name: "Le Numéro",
      })
    ).id;
    const tel = (phone: string) =>
      saveSeoProfile(A.ctx, {
        establishmentId: e,
        description: "",
        cuisines: "",
        priceRange: "",
        phone,
        email: "",
        website: "",
        menuUrl: "",
        links: {},
        keywords: "",
      });
    const message = async (m: string) => {
      const r = await getReviewCard(A.ctx, e);
      await saveReviewCard(A.ctx, e, applyCardMessage(r.card, m, r.defaults).card, db, r.card);
    };
    const lu = async () => (await getReviewCard(A.ctx, e)).card.infos.telephone;
    await tel("04 78 00 00 00");
    await message("fond noir");
    await tel("04 78 11 11 11");
    expect(await lu()).toBe("04 78 11 11 11");
    await message("Téléphone : 06 00 00 00 00");
    await tel("04 78 22 22 22");
    expect(await lu()).toBe("06 00 00 00 00");
    await message("enlève le téléphone");
    expect(await lu()).toBe("");
  });
  it("lien d'avis et signature changés par deux personnes : rien n'est effacé", async () => {
    await saveSettings(A.ctx, est, { reviewUrl: "https://g.page/r/UN/review", signature: "L'équipe" });
    await saveSettings(A.ctx, est, { reviewUrl: "https://g.page/r/DEUX/review", signature: "L'équipe" });
    // La seconde page montrait encore l'ancien lien, seule la signature a été touchée.
    await saveSettings(A.ctx, est, {
      reviewUrl: "https://g.page/r/UN/review",
      signature: "Le Patio",
      inchanges: new Set(["reviewUrl"]),
    });
    const s = await getSettings(A.ctx, est);
    expect(s).toMatchObject({ manualReviewUrl: "https://g.page/r/DEUX/review", signature: "Le Patio" });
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
    // Envoi interrompu : la carte et le PDF se faisaient ensuite sans le logo, sans prévenir.
    await expect(saveCardLogo(A.ctx, est, PNG.subarray(0, PNG.length - 20))).rejects.toThrow(/incomplet/);
    await saveCardLogo(A.ctx, est, PNG);
    const posee = await getReviewCard(A.ctx, est);
    expect(posee.logo).toBe("carte");
    // Logo remplacé (tour 37) : son adresse change, l'ancien n'est plus montré depuis la mémoire du navigateur.
    await saveCardLogo(A.ctx, est, new Uint8Array([...PNG, 0]));
    expect((await getReviewCard(A.ctx, est)).logoVersion).not.toBe(posee.logoVersion);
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
  it("fiche ALTAIR vide : téléphone et site de la fiche Google reliée, sans les marqueurs de suivi", async () => {
    const e = (
      await createEstablishment(A.ctx, {
        companyId: (await createCompany(A.ctx, { legalName: "CB SAS" })).id,
        name: "Le Zinc",
      })
    ).id;
    await db.insert(schema.integrationConnections).values({
      organizationId: A.ctx.organizationId,
      establishmentId: e,
      provider: "google_business",
      status: "connected",
      publicConfig: {
        locationName: "accounts/1/locations/3",
        insights: {
          info: {
            phone: "+33478000001",
            website: "https://www.zinc-exemple.fr/?utm_source=google&utm_medium=gmb",
            reviewUri: "https://g.page/r/ZINC/review",
          },
        },
      },
    });
    const O = "https://altair.test";
    let r = await getReviewCard(A.ctx, e, undefined, O);
    expect(r.card.infos).toMatchObject({ telephone: "04 78 00 00 01", site: "zinc-exemple.fr" });
    expect(r.card.phrase).toMatch(/sur Google/);
    // Le QR code peut mener à Tripadvisor : la carte ne promet plus Google.
    await savePlatform(A.ctx, e, "tripadvisor", { reviewUrl: "https://www.tripadvisor.fr/UserReviewEdit-g1-d2" });
    r = await getReviewCard(A.ctx, e, undefined, O);
    expect(r.reviewUrl).toContain(`${O}/avis/`);
    expect(r.card.phrase).toBe("Votre avis compte ! Scannez pour nous laisser un mot.");
  });
  it("logo trop grand : refusé avec la raison, au lieu d'une carte imprimée sans logo", async () => {
    const big = Uint8Array.from(PNG);
    big.set([0, 0, 0x13, 0x88, 0, 0, 0x13, 0x88], 16); // 5 000 × 5 000 annoncés
    await expect(saveCardLogo(A.ctx, est, big)).rejects.toThrow(/trop grand/);
  });
});
