/** « Arrêter l'envoi » d'un envoi groupé de réponses aux avis (C04-429). Google n'est jamais appelé. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { bulkQueued, stopBulkReplies } from "@/lib/services/marketing/avis-auto-arret";
import { cancelScheduledReply, editScheduledReply, publishNow } from "@/lib/services/marketing/avis-auto-actions";
import { oldReviewsPreview, oldReviewsState } from "@/lib/services/marketing/avis-auto-anciens";
import { makeTenant, resetTestDatabase } from "./helpers";

const P = schema.reviewPublications;
const NUIT = new Date("2026-12-29T22:30:00Z"); // 23 h 30 à Paris
const MATIN = new Date("2026-12-30T07:00:00Z");
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>, est: string, autre: string;
let seq = 0;

/** Un avis et sa réponse en file, comme un envoi groupé la laisse. */
async function enFile(o: {
  est?: string;
  replyText?: string;
  status?: string;
  next?: Date | null;
  auto?: boolean;
}): Promise<string> {
  const n = ++seq;
  const [v] = await db
    .insert(schema.reviews)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId: o.est ?? est,
      source: "google",
      externalId: `arret-${n}`,
      externalName: `accounts/1/locations/10/reviews/arret-${n}`,
      reviewedOn: "2026-10-01",
      rating: 5,
      author: `Client${n}`,
      fingerprint: `arret-${n}`,
      replyText: o.replyText ?? null,
      createdBy: A.ctx.userId,
    })
    .returning({ id: schema.reviews.id });
  await db.insert(P).values({
    organizationId: A.ctx.organizationId,
    establishmentId: o.est ?? est,
    reviewId: v!.id,
    rating: 5,
    text: `Merci Client${n} !`,
    status: o.status ?? "scheduled",
    scheduledFor: MATIN,
    nextAttemptAt: o.next === undefined ? MATIN : o.next,
    requestedBy: o.auto ? null : A.ctx.userId,
    updatedAt: NUIT,
  });
  return v!.id;
}
const etat = async (reviewId: string) => (await db.select().from(P).where(eq(P.reviewId, reviewId)))[0]!;

beforeAll(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  await resetTestDatabase();
  A = await makeTenant("Arret", "owner", ["marketing"]);
  B = await makeTenant("Voisin", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Arret SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Phare" })).id;
  autre = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Digue" })).id;
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});

describe("arrêter un envoi groupé de réponses", () => {
  it("retient seulement les anciens avis en file ; une réponse écrite à la main et les corrections restent prévues", async () => {
    const groupe = [await enFile({}), await enFile({}), await enFile({ status: "failed" })];
    const ecrite = await enFile({});
    await editScheduledReply(A.ctx, ecrite, "Merci beaucoup, à très vite chez nous.", NUIT);
    const avancee = await enFile({});
    await publishNow(A.ctx, avancee, NUIT);
    const correction = await enFile({ replyText: "Bonjour @[Prénom], merci !" });
    const automatique = await enFile({ auto: true });
    const ailleurs = await enFile({ est: autre });
    const partie = await enFile({ status: "publishing" });
    const abandonnee = await enFile({ status: "failed", next: null });

    expect(await bulkQueued(A.ctx, est, "anciens")).toBe(3);
    expect(await bulkQueued(A.ctx, est, "corrections")).toBe(1);
    // Trois du groupe, deux relues à la main, une qui part : la correction n'est pas un ancien avis (C04-430).
    expect(await oldReviewsState(A.ctx, est)).toMatchObject({ pending: 6 });
    await expect(stopBulkReplies({ ...A.ctx, role: "viewer" }, est, "anciens", NUIT)).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(stopBulkReplies(B.ctx, est, "anciens", NUIT)).rejects.toThrow();

    expect(await stopBulkReplies(A.ctx, est, "anciens", NUIT)).toEqual({ stopped: 3 });
    for (const id of groupe) expect(await etat(id)).toMatchObject({ status: "cancelled", nextAttemptAt: null });
    for (const id of [ecrite, avancee, correction, automatique, ailleurs])
      expect(await etat(id)).toMatchObject({ status: "scheduled" });
    expect(await etat(partie)).toMatchObject({ status: "publishing" });
    expect(await etat(abandonnee)).toMatchObject({ status: "failed" });
    // De nouveau « sans réponse » : le prochain appui les reprend (avec l'échec abandonné).
    expect(await oldReviewsState(A.ctx, est)).toMatchObject({ unanswered: 4 });
    await expect(stopBulkReplies(A.ctx, est, "anciens", NUIT)).rejects.toThrow(/Plus rien à arrêter/);

    expect(await stopBulkReplies(A.ctx, est, "corrections", NUIT)).toEqual({ stopped: 1 });
    expect(await etat(correction)).toMatchObject({ status: "cancelled" });
    const journal = await db
      .select({ after: schema.auditLog.after })
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "review.bulk_stop")),
      );
    expect(journal.map((j) => (j.after as { count: number }).count).sort()).toEqual([1, 3]);
  });

  it("une réponse modifiée, annulée puis reprise par un envoi groupé s'arrête avec lui", async () => {
    const id = await enFile({});
    await editScheduledReply(A.ctx, id, "Merci beaucoup, à très vite chez nous.", NUIT);
    expect(await bulkQueued(A.ctx, est, "anciens")).toBe(0);
    await cancelScheduledReply(A.ctx, id, NUIT);
    await db.update(P).set({ status: "scheduled", nextAttemptAt: MATIN }).where(eq(P.reviewId, id));
    expect(await stopBulkReplies(A.ctx, est, "anciens", NUIT)).toEqual({ stopped: 1 });
    expect(await etat(id)).toMatchObject({ status: "cancelled" });
  });

  it("avis retenus ou confiés à quelqu'un : la page ne dit pas que tout est répondu (C04-432)", async () => {
    const apercu = () => oldReviewsPreview(A.ctx, autre);
    await db.update(schema.reviews).set({ replyText: "Merci !" }).where(eq(schema.reviews.establishmentId, autre));
    expect(await apercu()).toMatchObject({ total: 0, waiting: 0, anyRead: true });
    await enFile({ est: autre, status: "blocked", next: null });
    const confie = await enFile({ est: autre, status: "cancelled", next: null });
    await db.update(schema.reviews).set({ assignedBy: A.ctx.userId }).where(eq(schema.reviews.id, confie));
    expect(await apercu()).toMatchObject({ total: 0, waiting: 2 });
    // Avis supprimé chez Google : plus personne ne l'attend.
    await db.update(P).set({ status: "skipped" }).where(eq(P.reviewId, confie));
    expect(await apercu()).toMatchObject({ waiting: 1 });
  });
});
