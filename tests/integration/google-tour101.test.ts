import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { reserverAvis } from "@/lib/services/marketing/avis-auto-commun";
import { assignReview } from "@/lib/services/marketing/reputation-attribution";
import { deleteReview, saveNote, saveReply } from "@/lib/services/marketing/reputation-reponses";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Tour 101 : deux personnes agissent sur le même avis au même moment (C21-263, C21-264). */
const V = schema.reviews,
  P = schema.reviewPublications;
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, id: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("EnMemeTemps", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Simultané SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
});
beforeEach(async () => {
  await db.delete(V).where(eq(V.establishmentId, est));
  const cle = { organizationId: A.org.id, establishmentId: est };
  const [r] = await db
    .insert(V)
    .values({
      ...cle,
      source: "google",
      reviewedOn: "2026-12-20",
      rating: 4,
      text: "Très bon",
      fingerprint: "x",
      createdBy: A.userId,
    })
    .returning();
  id = r!.id;
  await db.insert(P).values({
    ...cle,
    reviewId: id,
    rating: 4,
    text: "Merci",
    status: "scheduled",
    scheduledFor: new Date("2099-01-01T10:00:00Z"),
  });
});
afterAll(() => pool.end());

describe("Tour 101 : deux gestes au même moment sur un avis", () => {
  it("répondre et transmettre : les deux passent, sans blocage (C21-263)", async () => {
    for (let n = 0; n < 15; n++) {
      await db.update(V).set({ assignedTo: null, replyText: null, repliedAt: null }).where(eq(V.id, id));
      await db.update(P).set({ status: "scheduled" }).where(eq(P.reviewId, id));
      await Promise.all([
        saveReply(A.ctx, id, `Merci beaucoup ${n}`),
        assignReview(A.ctx, id, A.userId),
        saveNote(A.ctx, id, `Note ${n}`),
      ]);
      expect((await db.select().from(V).where(eq(V.id, id)))[0]).toMatchObject({
        replyText: `Merci beaucoup ${n}`,
        assignedTo: A.userId,
        internalNote: `Note ${n}`,
      });
    }
  });

  it("avis supprimé pendant le geste d'un collègue : dit clairement, jamais « enregistré » (C21-264)", async () => {
    // Le collègue tient l'avis, les gestes attendent, puis il le supprime.
    const gestes: Promise<unknown>[] = [];
    await db.transaction(async (tx) => {
      expect(await reserverAvis(tx, A.org.id, [id])).toEqual(new Set([id]));
      gestes.push(
        saveReply(A.ctx, id, "Merci beaucoup"),
        saveNote(A.ctx, id, "À rappeler"),
        assignReview(A.ctx, id, A.userId),
        deleteReview(A.ctx, id),
      );
      gestes.forEach((g) => g.catch(() => {}));
      await new Promise((r) => setTimeout(r, 400));
      await tx.delete(V).where(eq(V.id, id));
    });
    const [reponse, note, transmis, supprime] = await Promise.allSettled(gestes);
    for (const r of [reponse, note, transmis])
      expect(String((r as PromiseRejectedResult).reason)).toMatch(/Avis introuvable/);
    expect(supprime!.status).toBe("fulfilled");
    const journal = await db
      .select({ a: schema.auditLog.action })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.entityId, id));
    expect(journal).toEqual([]);
    expect(await reserverAvis(db as never, A.org.id, [])).toEqual(new Set());
  });
});
