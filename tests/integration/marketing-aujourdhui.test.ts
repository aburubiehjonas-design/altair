/** Marketing › Aujourd'hui (v0.634, audit Marketing lot 1) : chiffres lus, avis à relire, isolation, jamais de 0 inventé. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { marketingToday } from "@/lib/services/marketing/today";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>, est: string;
const TODAY = "2026-12-19";
const NOW = new Date("2026-12-19T10:00:00Z");

async function review(rating: number, reviewedOn: string, extra: Partial<typeof schema.reviews.$inferInsert> = {}) {
  const [r] = await db
    .insert(schema.reviews)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      source: "google",
      reviewedOn,
      rating,
      author: `Client ${rating}`,
      text: `Avis ${rating} étoiles`,
      fingerprint: `fp-${Math.random()}`,
      createdBy: A.userId,
      ...extra,
    })
    .returning();
  return r!;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Jour");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Jour SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Jour" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Marketing › Aujourd'hui", () => {
  it("sans avis ni Google : données manquantes, alerte de connexion, aucun 0 inventé", async () => {
    const t = await marketingToday(A.ctx, est, TODAY, NOW);
    expect(t.rating).toBeNull();
    expect(t.views).toBeNull();
    expect(t.toReviewCount).toBe(0);
    expect(t.alerts.some((a) => a.href === "/administration/connexions")).toBe(true);
  });

  it("note, avis de la semaine, avis 1-2 ★ à relire, réponse publiée avec @[Prénom] signalée", async () => {
    await review(5, "2026-12-18");
    await review(4, "2026-10-01");
    const low = await review(1, "2026-12-17");
    await review(2, "2026-12-16", { replyText: "Merci", repliedAt: NOW });
    await review(5, "2026-12-10", {
      replyText: "Bonjour @[Prénom], merci !",
      repliedAt: NOW,
      externalName: "accounts/1/locations/1/reviews/x",
    });
    const t = await marketingToday(A.ctx, est, TODAY, NOW);
    expect(t.rating).toMatchObject({ count: 5, average: "3.4" });
    expect(t.newThisWeek).toBe(3);
    expect(t.toReviewCount).toBe(1);
    expect(t.toReview.map((r) => r.id)).toEqual([low.id]);
    expect(t.broken).toBe(1);
    expect(t.alerts.some((a) => a.href === "/administration/modules/reponses-avis")).toBe(true);
  });

  it("droits et isolation", async () => {
    await expect(marketingToday(B.ctx, est, TODAY, NOW)).rejects.toThrow(PermissionDeniedError);
  });
});
