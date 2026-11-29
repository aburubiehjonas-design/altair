import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { ask, deleteConversation, getAiSettings, getConversation, listConversations, removeAiKey, runTool, saveAiSettings } from "@/lib/services/assistant";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TODAY = "2026-11-28";
const KEY = "sk-ant-test-0123456789abcdefghijklmnop";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Assistant");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Bistrot SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
});
afterAll(async () => { await pool.end(); });

describe("assistant", () => {
  it("réglages : clé vérifiée et chiffrée, droits", async () => {
    await expect(ask(A.ctx, { question: "Bonjour ?" }, TODAY)).rejects.toThrow(/non activé/);
    await expect(saveAiSettings(A.ctx, { apiKey: "pas-une-cle", monthlyCapUsd: "20" })).rejects.toThrow(/sk-ant-/);
    await expect(saveAiSettings({ ...A.ctx, role: "manager" }, { apiKey: KEY, monthlyCapUsd: "20" })).rejects.toThrow(PermissionDeniedError);
    expect(await saveAiSettings(A.ctx, { apiKey: "sk-ant-refuse-0123456789abcdefghijkl", monthlyCapUsd: "20" })).toMatchObject({ ok: false });
    expect(await saveAiSettings(A.ctx, { apiKey: KEY, monthlyCapUsd: "15,50" })).toEqual({ ok: true, error: null });
    const [c] = await db.select().from(schema.integrationConnections).where(eq(schema.integrationConnections.provider, "anthropic"));
    expect(c!.secretEnc).not.toContain("sk-ant");
    expect(await getAiSettings(A.ctx)).toMatchObject({ hasKey: true, status: "connected", monthlyCapUsd: "15.50", spentUsd: "0.00" });
  });

  it("question : outil appelé avec les droits de la personne, réponse et coût enregistrés", async () => {
    const { conversationId } = await ask(A.ctx, { question: "Quelles alertes aujourd'hui ?" }, TODAY);
    const c = await getConversation(A.ctx, conversationId);
    expect(c.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(c.messages[1]!.content).toMatch(/^Réponse simulée d'après l'outil alertes/);
    expect(c.messages[1]!.tools).toEqual([{ name: "alertes", input: { etablissement: "tous" } }]);
    expect(c.messages[1]!.costUsd).toBe("0.015600");
    await ask(A.ctx, { conversationId, question: "Et demain ?" }, TODAY);
    expect((await getConversation(A.ctx, conversationId)).messages).toHaveLength(4);
    await expect(getConversation(B.ctx, conversationId)).rejects.toThrow(/introuvable/);
    await expect(getConversation({ ...A.ctx, userId: B.ctx.userId }, conversationId)).rejects.toThrow(/introuvable/);
    await expect(ask({ ...A.ctx, role: "chef" }, { question: "Mon food cost ?" }, TODAY)).rejects.toThrow(PermissionDeniedError);
    expect((await getAiSettings(A.ctx)).spentUsd).toBe("0.03");
    await deleteConversation(A.ctx, conversationId);
    expect(await listConversations(A.ctx)).toHaveLength(0);
    // Supprimer la conversation ne remet pas la dépense à zéro ; la suppression est journalisée.
    expect((await getAiSettings(A.ctx)).spentUsd).toBe("0.03");
    const [audit] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "ai.conversation_delete"));
    expect(audit).toMatchObject({ entityId: conversationId, userId: A.ctx.userId, after: { messages: 4 } });
  });

  it("outils : dates contrôlées, accès refusé hors périmètre", async () => {
    expect((await runTool(A.ctx, "rapport_de_gestion", { du: "2026-11-01", au: "2026-12-31", etablissement: "tous" }, TODAY)).isError).toBe(true);
    const r = await runTool(A.ctx, "rapport_de_gestion", { du: "2026-11-01", au: "2026-11-28", etablissement: est }, TODAY);
    expect(r.isError).toBe(false);
    expect(JSON.parse(r.text)).toMatchObject({ periode: "du 01/11/2026 au 28/11/2026" });
    expect((await runTool(B.ctx, "reservations_du_jour", { date: TODAY, etablissement: est }, TODAY)).isError).toBe(true);
    expect((await runTool({ ...A.ctx, role: "accountant" }, "reservations_du_jour", { date: TODAY, etablissement: est }, TODAY)).text).toMatch(/non autorisé/);
    expect((await runTool(A.ctx, "inconnu", {}, TODAY)).isError).toBe(true);
  });

  it("dépense du mois comptée à l'heure de Paris", async () => {
    const [conv] = await db.insert(schema.aiConversations).values({ organizationId: B.ctx.organizationId, userId: B.ctx.userId, title: "Mois" }).returning();
    await db.insert(schema.aiMessages).values([
      // 31 janvier 23 h 30 à Paris : encore janvier.
      { organizationId: B.ctx.organizationId, conversationId: conv!.id, role: "assistant", content: "a", costUsd: "0.250000", createdAt: new Date("2030-01-31T22:30:00Z") },
      // 1er février 00 h 30 à Paris : déjà février.
      { organizationId: B.ctx.organizationId, conversationId: conv!.id, role: "assistant", content: "b", costUsd: "0.500000", createdAt: new Date("2030-01-31T23:30:00Z") },
    ]);
    expect((await getAiSettings(B.ctx, new Date("2030-01-31T23:45:00Z"))).spentUsd).toBe("0.50");
  });

  it("plafond mensuel et clé supprimée", async () => {
    await saveAiSettings(A.ctx, { apiKey: "", monthlyCapUsd: "1" });
    await db.update(schema.aiMessages).set({ costUsd: "1.000000" }).where(eq(schema.aiMessages.organizationId, A.ctx.organizationId));
    await ask(A.ctx, { question: "Première ?" }, TODAY);
    await db.update(schema.aiMessages).set({ costUsd: "1.000000" }).where(eq(schema.aiMessages.organizationId, A.ctx.organizationId));
    await expect(ask(A.ctx, { question: "Encore ?" }, TODAY)).rejects.toThrow(/Plafond mensuel/);
    await removeAiKey(A.ctx);
    await expect(ask(A.ctx, { question: "Encore ?" }, TODAY)).rejects.toThrow(/non activé/);
  });
});
