import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createUser } from "@/lib/services/core/auth";
import type { AccessContext, Role } from "@/lib/auth/permissions";
import { listAlerts } from "@/lib/services/core/alerts";
import {
  FeedbackError,
  addComment,
  deliveredIdeas,
  feedbackCounts,
  findSimilar,
  getFeedback,
  listFeedback,
  listNotifications,
  markNotificationsRead,
  mergeFeedback,
  readScreenshot,
  setFeedbackStatus,
  submitFeedback,
  toggleVote,
  triageQueue,
  unreadNotificationCount,
} from "@/lib/services/core/feedback";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let staff: AccessContext, cook: AccessContext;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

async function member(org: string, name: string, role: Role): Promise<AccessContext> {
  const userId = await createUser({ email: `${name}@test.local`, displayName: name, password: "MotDePasseTest-123" });
  await db.insert(schema.memberships).values({ userId, organizationId: org, role });
  return { userId, organizationId: org, role, establishmentIds: null };
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Soleil");
  B = await makeTenant("Autre");
  staff = await member(A.org.id, "Lea Serveuse", "staff");
  cook = await member(A.org.id, "Marc Cuisine", "cuisine");
});
afterAll(async () => {
  await pool.end();
});

describe("Boîte à idées", () => {
  let ideaId: string, dupId: string, bugId: string;

  it("enregistre une idée avec son contexte, la numérote et prévient la direction", async () => {
    const r = await submitFeedback(
      staff,
      {
        kind: "idee",
        title: "Exporter le planning en PDF",
        body: "Pour l'afficher en cuisine",
        pagePath: "/moi?semaine=2026-11-23",
      },
      null,
      { userAgent: "Test/1.0" },
    );
    ideaId = r.id;
    expect(r.number).toBe(1);
    const f = await getFeedback(A.ctx, ideaId);
    expect(f.item).toMatchObject({
      module: "espace-salarie",
      authorRole: "staff",
      status: "recue",
      pagePath: "/moi?semaine=2026-11-23",
      userAgent: "Test/1.0",
    });
    expect(f.votes).toBe(1); // l'auteur soutient d'office son idée
    expect(await unreadNotificationCount(A.ctx)).toBe(1);
    expect((await listNotifications(A.ctx))[0]!.title).toContain("Nouvelle idée n°1");
    // Le navigateur n'est montré qu'à la direction.
    expect((await getFeedback(staff, ideaId)).item.userAgent).toBeNull();
  });

  it("refuse une page d'origine externe et une capture qui n'est pas une image", async () => {
    const r = await submitFeedback(
      cook,
      { kind: "question", title: "Comment changer mon code ?", pagePath: "https://evil.example" },
      null,
    );
    expect((await getFeedback(A.ctx, r.id)).item.pagePath).toBeNull();
    await expect(
      submitFeedback(cook, { kind: "idee", title: "Une capture bizarre" }, new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])),
    ).rejects.toThrow(FeedbackError);
  });

  it("propose les doublons avant l'envoi", async () => {
    const sim = await findSimilar(cook, "export du planning pdf");
    expect(sim.map((x) => x.id)).toContain(ideaId);
  });

  it("garde un problème privé : visible par son auteur et la direction seulement", async () => {
    bugId = (
      await submitFeedback(
        cook,
        { kind: "probleme", title: "Le relevé du frigo 2 ne s'enregistre pas", pagePath: "/haccp/releves" },
        PNG,
      )
    ).id;
    expect((await getFeedback(cook, bugId)).item.module).toBe("haccp");
    await expect(getFeedback(staff, bugId)).rejects.toThrow(FeedbackError);
    await expect(readScreenshot(staff, bugId)).rejects.toThrow(FeedbackError);
    expect((await readScreenshot(A.ctx, bugId)).mime).toBe("image/png");
    expect((await listFeedback(staff)).some((x) => x.id === bugId)).toBe(false);
    expect((await listFeedback(A.ctx)).some((x) => x.id === bugId)).toBe(true);
    await expect(toggleVote(cook, bugId)).rejects.toThrow("On ne vote pas");
  });

  it("isole les organisations", async () => {
    expect(await listFeedback(B.ctx)).toEqual([]);
    await expect(getFeedback(B.ctx, ideaId)).rejects.toThrow(FeedbackError);
    await expect(toggleVote(B.ctx, ideaId)).rejects.toThrow(FeedbackError);
  });

  it("compte une voix par personne, retirable, et trie par soutien", async () => {
    dupId = (await submitFeedback(cook, { kind: "idee", title: "Planning en PDF pour la cuisine" }, null)).id;
    expect(await toggleVote(A.ctx, ideaId)).toEqual({ voted: true });
    expect(await toggleVote(A.ctx, ideaId)).toEqual({ voted: false });
    await toggleVote(A.ctx, ideaId);
    const votes = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, ideaId), eq(schema.auditLog.action, "feedback.vote")));
    expect(votes.map((v) => v.after)).toEqual([{ voted: true }, { voted: false }, { voted: true }]);
    const list = await listFeedback(staff, { kind: "idee" });
    expect(list[0]).toMatchObject({ id: ideaId, votes: 2, myVote: true });
    expect((await listFeedback(staff, { mine: true })).map((x) => x.id)).toEqual([ideaId]);
  });

  it("seule la direction change un statut ; « pas pour l'instant » exige une raison", async () => {
    await expect(setFeedbackStatus(staff, ideaId, { status: "prevue" })).rejects.toThrow();
    await expect(setFeedbackStatus(A.ctx, dupId, { status: "pas_maintenant" })).rejects.toThrow("Expliquez");
  });

  it("regroupe un doublon : voix transférées sans double compte, auteur prévenu", async () => {
    const before = await unreadNotificationCount(cook);
    const r = await mergeFeedback(A.ctx, dupId, 1);
    expect(r.keepId).toBe(ideaId);
    const f = await getFeedback(A.ctx, ideaId);
    expect(f.votes).toBe(3); // Léa, la direction, Marc
    expect(f.merged.map((m) => m.id)).toEqual([dupId]);
    expect((await listFeedback(A.ctx, { status: "toutes" })).some((x) => x.id === dupId)).toBe(false);
    expect(await unreadNotificationCount(cook)).toBe(before + 1);
    await expect(toggleVote(cook, dupId)).rejects.toThrow("regroupée");
    await expect(mergeFeedback(A.ctx, ideaId, 1)).rejects.toThrow("elle-même");
    // Un problème reste privé : ni regroupé dans une idée, ni receveur d'une idée.
    const bugNumber = (await getFeedback(A.ctx, bugId)).item.number;
    await expect(mergeFeedback(A.ctx, bugId, 1)).rejects.toThrow("Un problème ne se regroupe pas");
    await expect(mergeFeedback(A.ctx, ideaId, bugNumber)).rejects.toThrow("Un problème ne se regroupe pas");
    expect((await getFeedback(staff, ideaId)).thread.some((c) => c.body?.includes("frigo 2"))).toBe(false);
    expect(await getFeedback(staff, dupId)).toMatchObject({ isMerged: true, mergedInto: { id: ideaId } });
    expect((await getFeedback(staff, ideaId)).isMerged).toBe(false);
  });

  it("données anciennes : une idée regroupée dans un problème privé reste fermée sans en dévoiler le titre", async () => {
    const legacy = (await submitFeedback(staff, { kind: "idee", title: "Ancienne idée regroupée" }, null)).id;
    await db.update(schema.feedbackItems).set({ mergedIntoId: bugId }).where(eq(schema.feedbackItems.id, legacy));
    const seen = await getFeedback(staff, legacy);
    expect(seen).toMatchObject({ isMerged: true, mergedInto: null });
    expect(JSON.stringify(seen)).not.toContain("frigo 2");
    await expect(toggleVote(staff, legacy)).rejects.toThrow("regroupée");
    expect((await getFeedback(A.ctx, legacy)).mergedInto).toMatchObject({ id: bugId });
  });

  it("prévient l'auteur et les votants à chaque statut, et crédite l'idée livrée dans les Nouveautés", async () => {
    await markNotificationsRead(staff);
    await setFeedbackStatus(A.ctx, ideaId, { status: "prevue", note: "Prévue pour la semaine prochaine" });
    expect(await unreadNotificationCount(staff)).toBe(1);
    expect(await unreadNotificationCount(cook)).toBeGreaterThan(0);
    expect((await listNotifications(staff))[0]).toMatchObject({
      title: "Idée n°1 : Prévue",
      body: "Prévue pour la semaine prochaine",
      href: `/idees/${ideaId}`,
    });
    await setFeedbackStatus(A.ctx, ideaId, { status: "livree", releaseVersion: "0.34.0" });
    expect((await listNotifications(staff))[0]!.title).toBe("C'est livré : Exporter le planning en PDF");
    const d = await deliveredIdeas(staff);
    expect(d).toEqual([
      expect.objectContaining({ id: ideaId, authorName: "Lea Serveuse", releaseVersion: "0.34.0", votes: 3 }),
    ]);
    const thread = (await getFeedback(staff, ideaId)).thread
      .filter((c) => c.kind === "statut")
      .map((c) => `${c.fromStatus}>${c.toStatus}`);
    expect(thread).toEqual(["recue>prevue", "prevue>livree"]);
    expect((await feedbackCounts(staff)).livree).toBe(1);
  });

  it("une réponse de la direction compte comme première réponse ; la file de tri et l'alerte suivent le délai", async () => {
    const q = (await submitFeedback(staff, { kind: "question", title: "Où trouver les bulletins de paie ?" }, null)).id;
    expect((await triageQueue(A.ctx)).map((r) => r.id)).toContain(q);
    // Vieillir la question de 8 jours : elle passe en retard et déclenche l'alerte.
    await db
      .update(schema.feedbackItems)
      .set({ createdAt: new Date(Date.now() - 8 * 864e5) })
      .where(eq(schema.feedbackItems.id, q));
    expect((await triageQueue(A.ctx)).find((r) => r.id === q)?.late).toBe(true);
    // Boîte à idées retirée du site (05/12/2026, v0.202) : plus d'alerte « idées sans réponse ».
    expect((await listAlerts(A.ctx, [], "2026-11-29")).filter((a) => a.kind === "idee")).toHaveLength(0);
    expect((await listAlerts({ ...A.ctx, role: "manager" }, [], "2026-11-29")).some((a) => a.kind === "idee")).toBe(
      false,
    );
    await addComment(A.ctx, q, { body: "Dans Mon profil, rubrique Documents." });
    expect((await triageQueue(A.ctx)).some((r) => r.id === q)).toBe(false);
    expect((await getFeedback(staff, q)).thread.at(-1)?.kind).toBe("reponse");
    const [row] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, q), eq(schema.auditLog.action, "feedback.comment")));
    expect(row).toBeTruthy();
  });
});
