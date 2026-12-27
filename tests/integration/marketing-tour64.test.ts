/** Tours 64 et 67 : plat retiré de la carte (C04-296), publicité (C04-295) et newsletter (C04-301) pendant des congés. */
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { photoQueue } from "@/lib/services/marketing/google-posts-visuels";
import { socialPhotoQueue } from "@/lib/services/marketing/social-images";
import { createCampaign, getCampaign } from "@/lib/services/marketing/marketing";
import { marketingToday } from "@/lib/services/marketing/today";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { closeDays } from "@/lib/services/reservations/reservations-services";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));
const TODAY = "2026-12-20",
  NOW = new Date("2026-12-20T09:00:00Z");
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour 64");
  const co = await createCompany(A.ctx, { legalName: "Tour SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("ce qui part tout seul suit la carte et les congés", () => {
  it("la photo d'un plat retiré n'est plus proposée, celle de la salle reste", async () => {
    const dish = await saveRecipe(A.ctx, null, {
      name: "Tartare",
      course: "plat",
      portions: "1",
      sellingPriceTtc: "18,00",
      lines: [],
    });
    const data = Buffer.from("photo");
    for (const [title, recipeId] of [
      ["Tartare", dish.id],
      ["La salle", null],
    ] as const)
      await db.insert(schema.mediaAssets).values({
        organizationId: A.org.id,
        establishmentId: est,
        title,
        recipeId,
        source: "upload",
        mime: "image/jpeg",
        data,
        size: data.length,
        sha256: createHash("sha256").update(title).digest("hex"),
      });
    const shown = async () => {
      const lists = await Promise.all([
        socialPhotoQueue(A.org.id, est, db, 10),
        photoQueue(A.org.id, est, db, { unusedOnly: false, limit: 10 }),
      ]);
      return lists.map((l) => l.map((p) => p.title).sort());
    };
    expect(await shown()).toEqual([
      ["La salle", "Tartare"],
      ["La salle", "Tartare"],
    ]);
    await db.update(schema.recipes).set({ archivedAt: NOW }).where(eq(schema.recipes.id, dish.id));
    expect(await shown()).toEqual([["La salle"], ["La salle"]]);
  });

  it("des annonces qui tournent pendant des congés sont dites, pas pour un seul jour fermé", async () => {
    const told = async () =>
      (await marketingToday(A.ctx, est, TODAY, NOW)).alerts
        .map((a) => a.text)
        .filter((t) => /annonces tournent/.test(t));
    await closeDays(A.ctx, { establishmentId: est, from: "2026-12-21", to: "2026-12-21" }, TODAY);
    const spend = (day: string, amount: string) =>
      db.insert(schema.adSpendDays).values({
        organizationId: A.org.id,
        establishmentId: est,
        platform: "meta",
        day,
        spend: amount,
        currency: "EUR",
        impressions: 10,
        clicks: 1,
      });
    await spend("2026-12-10", "12.00");
    await spend("2026-12-19", "0.00");
    await closeDays(A.ctx, { establishmentId: est, from: "2026-12-22", to: "2026-12-26" }, TODAY);
    // Rien dépensé depuis hier : les annonces ne tournent plus.
    expect(await told()).toEqual([]);
    await spend("2026-12-20", "4.50");
    expect(await told()).toEqual([
      "Publicité Meta : des annonces tournent alors que le restaurant ferme du 21 décembre au 26 décembre. Mettez-les en pause dans Meta si vous ne voulez pas payer ces jours-là.",
    ]);
    await db.delete(schema.reservationExceptions);
    await closeDays(A.ctx, { establishmentId: est, from: "2026-12-21", to: "2026-12-21" }, TODAY);
    expect(await told()).toEqual([]);
  });
  it("newsletter en brouillon : une fermeture proche est dite, plus une fois envoyée (C04-301)", async () => {
    await db.delete(schema.reservationExceptions);
    const c = await createCampaign(A.ctx, {
      establishmentId: est,
      title: "Soirée",
      segment: "accord",
      subject: "Venez samedi",
      body: "Bonjour {prénom}, venez samedi.",
    });
    const away = async () => (await getCampaign(A.ctx, c.id, TODAY)).away;
    expect(await away()).toBeNull();
    await closeDays(A.ctx, { establishmentId: est, from: "2026-12-20", to: "2026-12-24" }, TODAY);
    expect(await away()).toEqual({ from: "2026-12-20", to: "2026-12-24", now: true });
    await db.update(schema.marketingCampaigns).set({ status: "envoyee", sentAt: NOW });
    expect(await away()).toBeNull();
  });
});
