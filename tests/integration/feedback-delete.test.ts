import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createUser } from "@/lib/services/auth";
import type { AccessContext, Role } from "@/lib/auth/permissions";
import { FeedbackError, addComment, canDeleteFeedback, deleteFeedback, getFeedback, mergeFeedback, submitFeedback, toggleVote } from "@/lib/services/feedback";
import { createTopic } from "@/lib/services/forum";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let staff: AccessContext, cook: AccessContext, director: AccessContext, founder: AccessContext;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

async function member(org: string, name: string, role: Role, platformAdmin = false): Promise<AccessContext> {
  const userId = await createUser({ email: `${name.replace(/\s/g, "-").toLowerCase()}@test.local`, displayName: name, password: "MotDePasseTest-123" });
  if (platformAdmin) await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, userId));
  await db.insert(schema.memberships).values({ userId, organizationId: org, role });
  return { userId, organizationId: org, role, establishmentIds: null };
}
const exists = async (id: string) => (await db.select({ id: schema.feedbackItems.id }).from(schema.feedbackItems).where(eq(schema.feedbackItems.id, id))).length === 1;
const rows = async (table: string, id: string) => Number(((await db.execute(sql.raw(`SELECT count(*)::int AS n FROM ${table} WHERE feedback_id = '${id}'`))).rows[0] as { n: number }).n);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Soleil");
  B = await makeTenant("Autre");
  staff = await member(A.org.id, "Lea Serveuse", "staff");
  cook = await member(A.org.id, "Marc Cuisine", "cuisine");
  director = await member(A.org.id, "Dora Directrice", "director");
  // Le fondateur d'ALTAIR : super-administrateur de la plateforme, simple employé dans cette organisation.
  founder = await member(A.org.id, "Fondateur", "staff", true);
});
afterAll(async () => { await pool.end(); });

describe("Suppression d'une idée", () => {
  it("l'auteur supprime la sienne : votes, commentaires, capture et notifications partent avec elle (une seule transaction, audit)", async () => {
    const r = await submitFeedback(staff, { kind: "idee", title: "Exporter le planning en PDF", body: "Pour la cuisine" }, PNG);
    await toggleVote(cook, r.id);
    await addComment(cook, r.id, { body: "Oui, bonne idée" });
    await addComment(A.ctx, r.id, { body: "On regarde" });
    expect(await rows("feedback_votes", r.id)).toBe(2);
    expect(await rows("feedback_comments", r.id)).toBe(2);
    expect(await canDeleteFeedback(staff, r.id)).toBe(true);
    expect((await getFeedback(staff, r.id)).canDelete).toBe(true);
    // Les autres membres sans droit de direction : refus, rien n'est effacé.
    expect(await canDeleteFeedback(cook, r.id)).toBe(false);
    expect((await getFeedback(cook, r.id)).canDelete).toBe(false);
    await expect(deleteFeedback(cook, r.id)).rejects.toThrow(/Seuls l'auteur et la direction/);
    expect(await exists(r.id)).toBe(true);
    const res = await deleteFeedback(staff, r.id);
    expect(res).toMatchObject({ number: r.number, title: "Exporter le planning en PDF" });
    expect(await exists(r.id)).toBe(false);
    expect(await rows("feedback_votes", r.id)).toBe(0);
    expect(await rows("feedback_comments", r.id)).toBe(0);
    expect(await db.select().from(schema.notifications).where(eq(schema.notifications.href, `/idees/${r.id}`))).toHaveLength(0);
    const [a] = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.action, "feedback.delete"), eq(schema.auditLog.entityId, r.id)));
    expect(a).toMatchObject({ organizationId: A.org.id, userId: staff.userId, after: { by: "auteur" } });
    expect(a!.before).toMatchObject({ number: r.number, votes: 2, comments: 2, screenshot: true });
    await expect(getFeedback(staff, r.id)).rejects.toThrow(FeedbackError);
  });

  it("la direction (directeur, propriétaire) supprime toute idée ; un sujet d'entraide lié reste", async () => {
    const r1 = await submitFeedback(cook, { kind: "question", title: "Comment changer mon code ?" }, null);
    const r2 = await submitFeedback(staff, { kind: "probleme", title: "Le bouton ne répond pas" }, null);
    const topic = await createTopic(staff, { category: "question", title: "Changer son code", body: "Comment faire pour changer son code ?" });
    await db.update(schema.forumTopics).set({ ideaId: r1.id }).where(eq(schema.forumTopics.id, topic.id));
    expect((await getFeedback(director, r1.id)).canDelete).toBe(true);
    await deleteFeedback(director, r1.id);
    await deleteFeedback(A.ctx, r2.id);
    expect(await exists(r1.id)).toBe(false);
    expect(await exists(r2.id)).toBe(false);
    const [t] = await db.select().from(schema.forumTopics).where(eq(schema.forumTopics.id, topic.id));
    expect(t).toMatchObject({ ideaId: null, title: "Changer son code" });
  });

  it("organisation cliente : le super-administrateur invité comme employé n'a que les droits de son rôle", async () => {
    const priv = await submitFeedback(cook, { kind: "probleme", title: "Problème privé chez le client" }, null);
    const idea = await submitFeedback(cook, { kind: "idee", title: "Idée d'un salarié du client" }, null);
    expect(await canDeleteFeedback(founder, priv.id)).toBe(false);
    expect(await canDeleteFeedback(founder, idea.id)).toBe(false);
    await expect(deleteFeedback(founder, priv.id)).rejects.toThrow(/introuvable/);
    await expect(deleteFeedback(founder, idea.id)).rejects.toThrow(/Seuls l'auteur et la direction/);
    expect(await exists(priv.id)).toBe(true);
    expect(await exists(idea.id)).toBe(true);
  });

  it("le super-administrateur de la plateforme supprime toute idée de son organisation de test, même un problème privé", async () => {
    await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, A.org.id));
    const r = await submitFeedback(cook, { kind: "probleme", title: "Problème privé du cuisinier" }, null);
    expect(await canDeleteFeedback(founder, r.id)).toBe(true);
    await deleteFeedback(founder, r.id);
    expect(await exists(r.id)).toBe(false);
    const [a] = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.action, "feedback.delete"), eq(schema.auditLog.entityId, r.id)));
    expect(a).toMatchObject({ userId: founder.userId, after: { by: "direction" } });
    await db.update(schema.organizations).set({ isTest: false }).where(eq(schema.organizations.id, A.org.id));
  });

  it("jamais une idée d'une autre organisation, même pour le propriétaire ou le super-administrateur", async () => {
    const rb = await submitFeedback(B.ctx, { kind: "idee", title: "Idée de l'autre organisation" }, null);
    await expect(deleteFeedback(A.ctx, rb.id)).rejects.toThrow(/introuvable/);
    await expect(deleteFeedback(founder, rb.id)).rejects.toThrow(/introuvable/);
    await expect(deleteFeedback(A.ctx, "pas-un-uuid")).rejects.toThrow(/introuvable/);
    expect(await canDeleteFeedback(founder, rb.id)).toBe(false);
    expect(await exists(rb.id)).toBe(true);
  });

  it("idée qui a absorbé des doublons : l'auteur ne peut plus la supprimer, la direction l'efface avec les doublons regroupés", async () => {
    const keep = await submitFeedback(staff, { kind: "idee", title: "Imprimer les étiquettes DLC" }, null);
    const dup = await submitFeedback(cook, { kind: "idee", title: "Étiquettes DLC imprimables" }, null);
    await mergeFeedback(A.ctx, dup.id, keep.number);
    expect(await canDeleteFeedback(staff, keep.id)).toBe(false);
    await expect(deleteFeedback(staff, keep.id)).rejects.toThrow(/regroupées/);
    // Un doublon regroupé peut être supprimé par son auteur (ses voix ont déjà été transférées).
    expect(await canDeleteFeedback(cook, dup.id)).toBe(true);
    await deleteFeedback(director, keep.id);
    expect(await exists(keep.id)).toBe(false);
    // Le doublon ne réapparaît pas comme idée ouverte sans voix.
    expect(await exists(dup.id)).toBe(false);
    const [a] = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.action, "feedback.delete"), eq(schema.auditLog.entityId, keep.id)));
    expect(a!.before).toMatchObject({ merged: [dup.number] });
    expect(await db.select().from(schema.notifications).where(inArray(schema.notifications.href, [`/idees/${keep.id}`, `/idees/${dup.id}`]))).toHaveLength(0);
  });
});
