/** Avis confié à quelqu'un avant le départ de la réponse automatique (C04-294) : ALTAIR ne répond pas à sa place. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { TAKEN_BY_PERSON } from "@/lib/reputation/reponse-annulee";
import { oldReviewsState } from "@/lib/services/marketing/avis-auto-anciens";
import { addReview } from "@/lib/services/marketing/reputation";
import { assignReview } from "@/lib/services/marketing/reputation-attribution";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));
const V = schema.reviews,
  P = schema.reviewPublications,
  TODAY = "2026-12-20",
  NOW = new Date("2026-12-20T21:30:00Z");
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;

async function review(requestedBy: string | null) {
  const r = await addReview(
    A.ctx,
    {
      establishmentId: est,
      source: "google",
      reviewedOn: TODAY,
      rating: 4,
      author: requestedBy ? "Second" : "Premier",
      text: null,
    },
    TODAY,
  );
  await db
    .update(V)
    .set({ externalName: `reviews/${r.id}` })
    .where(eq(V.id, r.id));
  await db.insert(P).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    reviewId: r.id,
    status: "scheduled",
    rating: 4,
    text: "Merci !",
    scheduledFor: new Date("2026-12-21T07:00:00Z"),
    nextAttemptAt: new Date("2026-12-21T07:00:00Z"),
    requestedBy,
  });
  return r.id;
}
const pub = async (id: string) => (await db.select().from(P).where(eq(P.reviewId, id)))[0]!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Avis confié");
  const co = await createCompany(A.ctx, { legalName: "Avis SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("avis confié et réponse automatique", () => {
  it("la réponse automatique en attente ne part plus, et l'envoi aux anciens avis le laisse", async () => {
    const id = await review(null);
    expect(await assignReview(A.ctx, id, A.ctx.userId, NOW)).toEqual({ stopped: true });
    expect(await pub(id)).toMatchObject({ status: "cancelled", nextAttemptAt: null, lastError: TAKEN_BY_PERSON });
    expect(await oldReviewsState(A.ctx, est)).toMatchObject({ unanswered: 0 });
    // Second appui : rien de plus. Transmission retirée : l'avis redevient à répondre, rien ne repart seul.
    expect(await assignReview(A.ctx, id, A.ctx.userId, NOW)).toEqual({ stopped: false });
    expect(await assignReview(A.ctx, id, null, NOW)).toEqual({ stopped: false });
    expect((await pub(id)).status).toBe("cancelled");
    expect(await oldReviewsState(A.ctx, est)).toMatchObject({ unanswered: 1 });
  });

  it("une réponse lancée par une personne garde son heure", async () => {
    const id = await review(A.ctx.userId);
    expect(await assignReview(A.ctx, id, A.ctx.userId, NOW)).toEqual({ stopped: false });
    expect((await pub(id)).status).toBe("scheduled");
  });
});
