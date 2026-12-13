/** « Mes notes partout » v0.396 : notes recopiées, liens, QR code équilibré (page publique), isolation entre organisations. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { saveSettings } from "@/lib/services/reputation";
import { platformBoard, recordRating, resolveReviewQr, reviewQrUrl, savePlatform, setQrMode } from "@/lib/services/review-platforms";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>, est: string;
const O = "https://altair.test";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("NotesPartout");
  B = await makeTenant("Autre");
  est = (await createEstablishment(A.ctx, { companyId: (await createCompany(A.ctx, { legalName: "NP SAS" })).id, name: "La Terrasse" })).id;
});
afterAll(async () => { await pool.end(); });

describe("mes notes partout", () => {
  it("note recopiée par plateforme, tendance sur une semaine, note globale pondérée", async () => {
    await recordRating(A.ctx, est, "tripadvisor", { rating: "4,2", count: "100" }, "2026-12-01");
    await recordRating(A.ctx, est, "tripadvisor", { rating: "4,4", count: "110" }, "2026-12-10");
    await recordRating(A.ctx, est, "thefork", { rating: "4,9", count: "1 000" }, "2026-12-10");
    const b = await platformBoard(A.ctx, est, "2026-12-13", O);
    const t = b.rows.find((r) => r.code === "tripadvisor")!;
    expect(t).toMatchObject({ rating: "4.4", count: 110, recordedOn: "2026-12-10", delta: "+0,2", stale: false, origin: "saisie" });
    expect(b.combined).toEqual({ rating: "4.9", count: 1110, platforms: 2 });
    expect(b.rows.find((r) => r.code === "google")!.rating).toBeNull();
    expect((await platformBoard(A.ctx, est, "2026-12-25", O)).toUpdate).toBe(2);
  });
  it("note ou lien invalide refusé", async () => {
    await expect(recordRating(A.ctx, est, "tripadvisor", { rating: "7", count: "" }, "2026-12-13")).rejects.toThrow(/Note invalide/);
    await expect(savePlatform(A.ctx, est, "tripadvisor", { reviewUrl: "http://x" })).rejects.toThrow(/https/);
    await expect(savePlatform(A.ctx, est, "inconnue", {})).rejects.toThrow();
  });
  it("QR équilibré : lien ALTAIR dès deux plateformes, scan vers la moins fournie, compté", async () => {
    await saveSettings(A.ctx, est, { reviewUrl: "https://g.page/r/terrasse/review" });
    expect(await reviewQrUrl(A.ctx, est, O)).toBe("https://g.page/r/terrasse/review");
    await recordRating(A.ctx, est, "google", { rating: "4,7", count: "800" }, "2026-12-13");
    await savePlatform(A.ctx, est, "tripadvisor", { pageUrl: "https://www.tripadvisor.fr/Restaurant_Review-x", reviewUrl: "https://www.tripadvisor.fr/UserReviewEdit-x", inQr: true });
    const link = await reviewQrUrl(A.ctx, est, O);
    expect(link).toMatch(/^https:\/\/altair\.test\/avis\/[\w-]{16,}$/);
    const token = link!.split("/avis/")[1]!;
    expect(await resolveReviewQr(token)).toEqual({ url: "https://www.tripadvisor.fr/UserReviewEdit-x", platform: "tripadvisor" });
    const b = await platformBoard(A.ctx, est, "2026-12-13", O);
    expect(b.target?.code).toBe("tripadvisor");
    expect(b.scans30).toEqual([{ platform: "tripadvisor", scans: 1 }]);
    await setQrMode(A.ctx, est, "google");
    expect(await resolveReviewQr(token)).toEqual({ url: "https://g.page/r/terrasse/review", platform: "google" });
    expect(await reviewQrUrl(A.ctx, est, O)).toBe("https://g.page/r/terrasse/review");
    expect(await resolveReviewQr("inconnu-inconnu-inconnu")).toBeNull();
  });
  it("une autre organisation ne voit ni ne modifie rien", async () => {
    await expect(platformBoard(B.ctx, est, "2026-12-13", O)).rejects.toThrow();
    await expect(recordRating(B.ctx, est, "tripadvisor", { rating: "1", count: "1" }, "2026-12-13")).rejects.toThrow();
    await expect(savePlatform(B.ctx, est, "tripadvisor", { reviewUrl: "https://evil.example/x" })).rejects.toThrow();
  });
});
