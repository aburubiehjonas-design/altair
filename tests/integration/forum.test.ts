import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createUser } from "@/lib/services/auth";
import type { AccessContext, Role } from "@/lib/auth/permissions";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { FeedbackError, getFeedback, listNotifications, setFeedbackStatus, submitFeedback, toggleVote } from "@/lib/services/feedback";
import { addReply, contributors, createTopic, getTopic, hideReply, isAmbassador, listTopics, markSolution, moderateTopic, setAmbassador, topicToIdea, unansweredCount } from "@/lib/services/forum";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let staff: AccessContext, cook: AccessContext, chef: AccessContext;

async function member(org: string, name: string, role: Role): Promise<AccessContext> {
  const userId = await createUser({ email: `${name.replace(/\s/g, "")}@forum.local`, displayName: name, password: "MotDePasseTest-123" });
  await db.insert(schema.memberships).values({ userId, organizationId: org, role });
  return { userId, organizationId: org, role, establishmentIds: null };
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Soleil");
  B = await makeTenant("Autre");
  staff = await member(A.org.id, "Lea Serveuse", "staff");
  cook = await member(A.org.id, "Marc Cuisine", "cuisine");
  chef = await member(A.org.id, "Paul Chef", "chef");
});
afterAll(async () => { await pool.end(); });

/** Attend que `n` requêtes de la base de test soient bloquées sur un verrou (ordonnancement déterministe des courses). */
async function waitForLockWaiters(n: number) {
  for (let i = 0; i < 200; i++) {
    const r = await pool.query<{ n: number }>("select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'");
    if (r.rows[0]!.n >= n) return;
    await new Promise((ok) => setTimeout(ok, 25));
  }
  throw new Error("Aucune requête en attente de verrou.");
}

describe("Entraide", () => {
  let qId: string, tipId: string, answerId: string;

  it("ouvre un sujet numéroté et prévient la direction", async () => {
    const q = await createTopic(staff, { category: "question", title: "Comment corriger un relevé ?", body: "Je me suis trompée de frigo ce matin.", module: "haccp" });
    qId = q.id;
    expect(q.number).toBe(1);
    expect((await listNotifications(A.ctx)).some((n) => n.kind === "forum_sujet" && n.href === `/idees/entraide/${qId}`)).toBe(true);
    await expect(createTopic(staff, { category: "question", title: "Hop", body: "trop court" })).rejects.toThrow();
    tipId = (await createTopic(chef, { category: "astuce", title: "Relevés en 30 secondes", body: "Ouvrez HACCP depuis l'icône sur l'écran d'accueil du téléphone." })).id;
    expect(await unansweredCount(staff)).toBe(2);
  });

  it("isole les organisations", async () => {
    expect(await listTopics(B.ctx)).toHaveLength(0);
    await expect(getTopic(B.ctx, qId)).rejects.toThrow(FeedbackError);
    await expect(addReply(B.ctx, qId, { body: "Intrus" })).rejects.toThrow(FeedbackError);
  });

  it("répond, prévient l'auteur, et seul l'auteur ou un ambassadeur choisit la solution", async () => {
    answerId = (await addReply(chef, qId, { body: "Ouvrez le relevé, puis « Corriger » : l'original reste dans l'historique." })).id;
    await addReply(cook, qId, { body: "Ou demandez au responsable." });
    expect((await listNotifications(staff)).some((n) => n.kind === "forum_reponse")).toBe(true);
    await expect(markSolution(cook, qId, answerId)).rejects.toThrow(FeedbackError);
    await markSolution(staff, qId, answerId);
    const t = await getTopic(staff, qId);
    expect(t.replies.find((r) => r.id === answerId)!.solution).toBe(true);
    expect((await listNotifications(chef)).some((n) => n.kind === "forum_solution")).toBe(true);
    expect((await listTopics(staff, { filter: "resolus" })).map((x) => x.id)).toEqual([qId]);
    expect((await listTopics(staff, { filter: "sans_reponse" })).map((x) => x.id)).toEqual([tipId]);
    await expect(markSolution(staff, tipId, null)).rejects.toThrow(/question/);
  });

  it("ambassadeurs nommés par la direction : modération et notification des nouveaux sujets", async () => {
    await expect(setAmbassador(cook, cook.userId, true)).rejects.toThrow(PermissionDeniedError);
    await expect(moderateTopic(cook, tipId, { pinned: true })).rejects.toThrow(FeedbackError);
    await setAmbassador(A.ctx, cook.userId, true);
    expect(await isAmbassador(cook)).toBe(true);
    expect((await listNotifications(cook)).some((n) => n.kind === "forum_ambassadeur")).toBe(true);
    await moderateTopic(cook, tipId, { pinned: true });
    expect((await listTopics(staff))[0]!.id).toBe(tipId);
    await moderateTopic(cook, qId, { locked: true });
    await expect(addReply(staff, qId, { body: "Encore une question" })).rejects.toThrow(/fermé/);
    await addReply(cook, qId, { body: "Je ferme : c'est résolu." });
    await createTopic(staff, { category: "discussion", title: "Organisation du service du midi", body: "Comment vous répartissez les tables ?" });
    expect((await listNotifications(cook)).some((n) => n.kind === "forum_sujet")).toBe(true);
    await expect(setAmbassador(A.ctx, B.ctx.userId, true)).rejects.toThrow(FeedbackError);
  });

  it("masque une réponse : invisible pour l'équipe, retirée comme solution", async () => {
    await hideReply(cook, answerId, true);
    const forStaff = await getTopic(staff, qId);
    expect(forStaff.replies.some((r) => r.id === answerId)).toBe(false);
    expect(forStaff.topic.solutionReplyId).toBeNull();
    expect((await getTopic(A.ctx, qId)).replies.find((r) => r.id === answerId)!.hidden).toBe(true);
    await hideReply(cook, answerId, false);
    await markSolution(staff, qId, answerId);
  });

  it("masque un sujet pour l'équipe (direction seulement)", async () => {
    const t = await createTopic(cook, { category: "discussion", title: "Sujet hors propos", body: "Message à retirer de la liste." });
    await moderateTopic(A.ctx, t.id, { hidden: true });
    expect((await listTopics(staff)).some((x) => x.id === t.id)).toBe(false);
    await expect(getTopic(staff, t.id)).rejects.toThrow(FeedbackError);
    expect((await getTopic(cook, t.id)).topic.hidden).toBe(true); // l'auteur le voit encore
  });

  it("transforme un sujet en idée une seule fois, avec le lien retour", async () => {
    await expect(topicToIdea(staff, tipId)).rejects.toThrow(FeedbackError);
    const idea = await topicToIdea(chef, tipId);
    const f = await getFeedback(A.ctx, idea.id);
    expect(f.item).toMatchObject({ kind: "idee", title: "Relevés en 30 secondes", pagePath: `/idees/entraide/${tipId}` });
    expect((await getTopic(staff, tipId)).idea?.id).toBe(idea.id);
    await expect(topicToIdea(chef, tipId)).rejects.toThrow(/déjà/);
  });

  it("double clic sur « Transformer en idée » : une seule idée, liée au sujet", async () => {
    const t = await createTopic(A.ctx, { category: "astuce", title: "Étiquettes de traçabilité", body: "Photographiez l'étiquette avant de jeter l'emballage." });
    const first = await submitFeedback(A.ctx, { kind: "idee", title: "Étiquettes de traçabilité (premier clic)" }, null);
    const other = await pool.connect();
    try {
      // Le premier clic lie le sujet ; sa transaction n'est pas encore validée quand le second arrive.
      await other.query("begin");
      await other.query("update forum_topics set idea_id = $1 where id = $2", [first.id, t.id]);
      const second = topicToIdea(A.ctx, t.id);
      second.catch(() => {});
      await waitForLockWaiters(1);
      await other.query("commit");
      await expect(second).rejects.toThrow(/déjà/);
    } finally { other.release(); }
    const ideas = (await db.select().from(schema.feedbackItems)).filter((f) => f.pagePath === `/idees/entraide/${t.id}`);
    expect(ideas).toHaveLength(0); // aucune idée orpheline créée par le second clic
    expect((await getTopic(A.ctx, t.id)).idea?.id).toBe(first.id);
  });
});

describe("Contributeurs", () => {
  it("compte les points de chacun, sans se compter soi-même", async () => {
    const idea = await submitFeedback(staff, { kind: "idee", title: "Imprimer les étiquettes en lot" }, null);
    await toggleVote(cook, idea.id);
    await toggleVote(chef, idea.id);
    await setFeedbackStatus(A.ctx, idea.id, { status: "livree" });
    const rows = await contributors(staff);
    const lea = rows.find((r) => r.name === "Lea Serveuse")!;
    expect(lea).toMatchObject({ ideas: 1, delivered: 1, votesReceived: 2, topics: 2, solutions: 0 });
    expect(lea.points).toBe(2 + 10 + 2 + 2);
    const paul = rows.find((r) => r.name === "Paul Chef")!;
    expect(paul.solutions).toBe(1);
    expect(paul.ideas).toBe(1); // l'idée issue de son astuce
    const marc = rows.find((r) => r.name === "Marc Cuisine")!;
    expect(marc.ambassador).toBe(true);
    expect(rows[0]!.points).toBeGreaterThanOrEqual(rows[rows.length - 1]!.points);
    expect((await contributors(B.ctx)).map((r) => r.name)).toEqual(["Autre"]);
  });
});
