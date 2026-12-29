/** « Mes notes partout » v0.396 : notes recopiées, liens, QR code équilibré (page publique), isolation entre organisations. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveSettings } from "@/lib/services/marketing/reputation-reglages";
import {
  confirmPage,
  platformBoard,
  recordRating,
  resolveReviewQr,
  reviewQrChoice,
  reviewQrUrl,
  savePlatform,
  setQrMode,
} from "@/lib/services/marketing/review-platforms";
import { db, schema } from "@/lib/db/pool";
import { GOOGLE_PROVIDER } from "@/lib/services/marketing/google-connection";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>, est: string;
const O = "https://altair.test";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("NotesPartout");
  B = await makeTenant("Autre");
  est = (
    await createEstablishment(A.ctx, {
      companyId: (await createCompany(A.ctx, { legalName: "NP SAS" })).id,
      name: "La Terrasse",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("mes notes partout", () => {
  // Les notes de ce fichier sont datées de décembre 2026 : le jour aussi, sinon elles vieillissent avec l'horloge (tour 95).
  beforeAll(() => void vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-14T10:00:00Z") }));
  afterAll(() => void vi.useRealTimers());
  it("note recopiée par plateforme, tendance sur une semaine, note globale pondérée", async () => {
    await recordRating(A.ctx, est, "tripadvisor", { rating: "4,2", count: "100" }, "2026-12-01");
    await recordRating(A.ctx, est, "tripadvisor", { rating: "4,4", count: "110" }, "2026-12-10");
    await recordRating(A.ctx, est, "thefork", { rating: "4,9", count: "1 000" }, "2026-12-10");
    const b = await platformBoard(A.ctx, est, "2026-12-13", O);
    const t = b.rows.find((r) => r.code === "tripadvisor")!;
    expect(t).toMatchObject({
      rating: "4.4",
      count: 110,
      recordedOn: "2026-12-10",
      delta: "+0,2",
      stale: false,
      origin: "saisie",
    });
    expect(b.combined).toEqual({ rating: "4.9", count: 1110, platforms: 2 });
    expect(b.rows.find((r) => r.code === "google")!.rating).toBeNull();
    expect((await platformBoard(A.ctx, est, "2026-12-25", O)).toUpdate).toBe(2);
  });
  it("note ou lien invalide refusé", async () => {
    await expect(recordRating(A.ctx, est, "tripadvisor", { rating: "7", count: "" }, "2026-12-13")).rejects.toThrow(
      /Note invalide/,
    );
    await expect(savePlatform(A.ctx, est, "tripadvisor", { reviewUrl: "http://x" })).rejects.toThrow(/https/);
    await expect(savePlatform(A.ctx, est, "inconnue", {})).rejects.toThrow();
  });
  it("QR équilibré : lien ALTAIR dès deux plateformes, scan vers la moins fournie, compté", async () => {
    await saveSettings(A.ctx, est, { reviewUrl: "https://g.page/r/terrasse/review" });
    expect(await reviewQrUrl(A.ctx, est, O)).toBe("https://g.page/r/terrasse/review");
    expect(await reviewQrChoice(A.ctx, est)).toBeNull(); // une seule plateforme : aucun choix à proposer
    await recordRating(A.ctx, est, "google", { rating: "4,7", count: "800" }, "2026-12-13");
    await savePlatform(A.ctx, est, "tripadvisor", {
      pageUrl: "https://www.tripadvisor.fr/Restaurant_Review-x",
      reviewUrl: "https://www.tripadvisor.fr/UserReviewEdit-x",
      inQr: true,
    });
    const link = await reviewQrUrl(A.ctx, est, O);
    expect(link).toMatch(/^https:\/\/altair\.test\/avis\/[\w-]{16,}$/);
    const token = link!.split("/avis/")[1]!;
    expect(await resolveReviewQr(token)).toEqual({
      url: "https://www.tripadvisor.fr/UserReviewEdit-x",
      platform: "tripadvisor",
    });
    const b = await platformBoard(A.ctx, est, "2026-12-13", O);
    expect(b.target?.code).toBe("tripadvisor");
    expect(b.scans30).toEqual([{ platform: "tripadvisor", scans: 1 }]);
    expect(await reviewQrChoice(A.ctx, est)).toEqual({
      scans: [{ label: "Tripadvisor", scans: 1 }],
      mode: "equilibre",
      platforms: [expect.objectContaining({ label: "Google" }), expect.objectContaining({ label: "Tripadvisor" })],
    });
    await expect(reviewQrChoice(B.ctx, est)).rejects.toThrow();
    await setQrMode(A.ctx, est, "google");
    expect((await reviewQrChoice(A.ctx, est))!.mode).toBe("google");
    expect(await resolveReviewQr(token)).toEqual({ url: "https://g.page/r/terrasse/review", platform: "google" });
    expect(await reviewQrUrl(A.ctx, est, O)).toBe("https://g.page/r/terrasse/review");
    expect(await resolveReviewQr("inconnu-inconnu-inconnu")).toBeNull();
    // Tour 72 : « toujours Google » sans lien Google (compte déconnecté) : le QR déjà imprimé mène à l'autre site.
    await saveSettings(A.ctx, est, { reviewUrl: "" });
    expect((await resolveReviewQr(token))?.platform).toBe("tripadvisor");
    await savePlatform(A.ctx, est, "facebook", { reviewUrl: "https://www.facebook.com/x/reviews", inQr: true });
    expect(await reviewQrUrl(A.ctx, est, O)).toBe(link);
    await savePlatform(A.ctx, est, "facebook", { inQr: false });
    await saveSettings(A.ctx, est, { reviewUrl: "https://g.page/r/terrasse/review" });
  });
  it("v0.430 : pages retrouvées sur la fiche Google, confirmées d'un clic ; sinon recherche avec le nom et l'adresse de la fiche", async () => {
    const est2 = (
      await createEstablishment(A.ctx, {
        companyId: (await createCompany(A.ctx, { legalName: "NP2 SAS" })).id,
        name: "Nom interne",
      })
    ).id;
    await db.insert(schema.integrationConnections).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est2,
      provider: GOOGLE_PROVIDER,
      status: "connected",
      publicConfig: {
        locationName: "accounts/1/locations/2",
        title: "Le Bistrot Test",
        insights: {
          info: {
            title: "Le Bistrot Test",
            address: "3 rue X, 75011 Paris",
            links: [
              "https://www.facebook.com/bistrottest",
              "https://www.thefork.fr/restaurant/le-bistrot-test-r99?cc=ggl",
            ],
          },
        },
      },
    });
    let b = await platformBoard(A.ctx, est2, "2026-12-14", O);
    const row = (c: string) => b.rows.find((r) => r.code === c)!;
    expect(row("facebook")).toMatchObject({ found: "https://www.facebook.com/bistrottest", foundFrom: "google" });
    expect(row("thefork")).toMatchObject({
      found: "https://www.thefork.fr/restaurant/le-bistrot-test-r99",
      foundFrom: "google",
    });
    expect(row("tripadvisor").found).toBeNull();
    expect(decodeURIComponent(row("tripadvisor").searchUrl!.split("q=")[1]!)).toBe(
      '"Le Bistrot Test" 75011 Paris site:tripadvisor.fr',
    );
    expect(b.rows.map((r) => r.code)).not.toContain("ubereats");

    await confirmPage(A.ctx, est2, "facebook", row("facebook").found!);
    await expect(confirmPage(A.ctx, est2, "tripadvisor", "https://www.facebook.com/bistrottest")).rejects.toThrow(
      /pas une page de restaurant Tripadvisor/,
    );
    await confirmPage(
      A.ctx,
      est2,
      "tripadvisor",
      "https://www.tripadvisor.fr/Restaurant_Review-g187147-d42-Reviews-Le_Bistrot_Test-Paris.html",
    );
    b = await platformBoard(A.ctx, est2, "2026-12-14", O);
    expect(row("facebook")).toMatchObject({
      pageUrl: "https://www.facebook.com/bistrottest",
      reviewUrl: "https://www.facebook.com/bistrottest/reviews",
      found: null,
      searchUrl: null,
      inQr: true,
    });
    expect(row("tripadvisor")).toMatchObject({ reviewUrl: "https://www.tripadvisor.fr/UserReviewEdit-g187147-d42" });
    await expect(confirmPage(B.ctx, est2, "yelp", "https://www.yelp.fr/biz/x")).rejects.toThrow();
  });
  it("une autre organisation ne voit ni ne modifie rien", async () => {
    await expect(platformBoard(B.ctx, est, "2026-12-13", O)).rejects.toThrow();
    await expect(recordRating(B.ctx, est, "tripadvisor", { rating: "1", count: "1" }, "2026-12-13")).rejects.toThrow();
    await expect(savePlatform(B.ctx, est, "tripadvisor", { reviewUrl: "https://evil.example/x" })).rejects.toThrow();
  });
});
