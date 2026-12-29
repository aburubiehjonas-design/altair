/** Audit 360°, chantier 04, tour 135 : avis de l'accueil « À faire », ceux qu'une personne doit vraiment traiter. Données fictives. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { REVIEW_GONE } from "@/lib/google/moderation";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { lateNegativeReviews } from "@/lib/services/marketing/reputation-alertes";
import { listReviews } from "@/lib/services/marketing/reputation-lecture";
import { marketingToday } from "@/lib/services/marketing/today";
import { homeTodo } from "@/lib/services/steering/home-todo";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-28T10:00:00Z");
const hours = (h: number) => new Date(NOW.getTime() + h * 3_600_000);
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
let n = 0;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Avis à traiter");
  const co = await createCompany(A.ctx, { legalName: "Avis fictifs SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot fictif" })).id;
});
beforeEach(async () => {
  await db.delete(schema.reviews);
});
afterAll(async () => {
  await pool.end();
});

/** Un avis et, au besoin, sa réponse automatique. */
async function avis(
  rating: number,
  extra: Partial<typeof schema.reviews.$inferInsert> = {},
  publication?: Partial<typeof schema.reviewPublications.$inferInsert>,
) {
  const own = { organizationId: A.ctx.organizationId, establishmentId: est, rating };
  const [r] = await db
    .insert(schema.reviews)
    .values({
      ...own,
      source: "google",
      reviewedOn: "2026-12-20",
      author: "Client fictif",
      text: "Avis fictif",
      fingerprint: `avis-a-traiter-${++n}`,
      createdBy: A.ctx.userId,
      ...extra,
    })
    .returning();
  if (publication)
    await db
      .insert(schema.reviewPublications)
      .values({ ...own, reviewId: r!.id, text: "Merci !", status: "scheduled", updatedAt: NOW, ...publication });
}
const taches = async () =>
  (await homeTodo(A.ctx, ["marketing"], NOW)).tasks
    .filter((t) => t.key.startsWith("marketing-avis"))
    .map((t) => [t.title, t.detail, t.href]);
const repondu = { replyText: "Merci !", repliedAt: hours(-240) };

describe("accueil : avis à traiter", () => {
  it("réponses qui partent seules : rien à faire, et leur nombre est dit à côté des autres (C04-391)", async () => {
    await avis(5, {}, { scheduledFor: hours(5) });
    await avis(4, {}, { status: "failed", scheduledFor: hours(-3), nextAttemptAt: hours(1) });
    expect(await taches()).toEqual([]);
    await avis(2);
    expect(await taches()).toEqual([
      [
        "Avis sans réponse",
        "dont 1 avis à 1 ou 2 étoiles · 2 autres réponses partiront seules",
        "/reputation?f=a_repondre#avis",
      ],
    ]);
  });

  it("réponse prévue restée bloquée plus d'un jour ou refusée : à faire ; avis supprimé chez Google : jamais (C04-391)", async () => {
    await avis(5, {}, { scheduledFor: hours(-30) });
    await avis(5, {}, { status: "blocked" });
    await avis(5, {}, { status: "failed" });
    await avis(1, {}, { status: "skipped", lastError: REVIEW_GONE });
    expect(await taches()).toEqual([
      ["3 avis sans réponse", "réponses prêtes à relire", "/reputation?f=a_repondre#avis"],
    ]);
  });

  it("avis déjà répondus qui attendent une autre réponse : dits aussi (C04-390)", async () => {
    await avis(5, repondu, { status: "published", googleReplyState: "PUBLISHED" });
    expect(await taches()).toEqual([]);
    await avis(5, repondu, { status: "published", googleReplyState: "DELETED", updatedAt: hours(-24) });
    const detail = "réponse disparue de Google ou retenue, ou note baissée depuis";
    expect(await taches()).toEqual([["Avis déjà répondu à revoir", detail, "/reputation?f=a_relire#avis"]]);
    await avis(1, { ...repondu, externalUpdatedAt: hours(-24) });
    expect(await taches()).toEqual([["2 avis déjà répondus à revoir", detail, "/reputation?f=a_relire#avis"]]);
  });

  it("avis supprimé chez Google : plus jamais « à répondre », ni en retard, ni à relire (C04-392)", async () => {
    const today = "2026-12-28";
    await avis(1, { assignedTo: A.ctx.userId }, { status: "skipped", lastError: REVIEW_GONE });
    await avis(1, { assignedTo: A.ctx.userId });
    for (const filter of ["a_repondre", "transmis"] as const)
      expect((await listReviews(A.ctx, { selection: est, filter }, today)).total).toBe(1);
    const { stats, total } = await listReviews(A.ctx, { selection: est }, today);
    expect(total).toBe(2);
    // Le taux de réponse n'est pas embelli : l'avis supprimé reste un avis sans réponse.
    expect(stats).toMatchObject({ count: 2, replied: 0, unanswered: 1, lateNegative: 1, responseRatePct: 0 });
    expect(await lateNegativeReviews(A.ctx, [est], today)).toHaveLength(1);
    expect((await marketingToday(A.ctx, est, today, NOW)).toReviewCount).toBe(1);
  });
});
