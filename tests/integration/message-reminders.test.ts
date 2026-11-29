import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { acceptInvite } from "@/lib/services/employee-space";
import { loadAccessContext } from "@/lib/services/access";
import { inviteMember } from "@/lib/services/members";
import { getConversation, getMessageEmails, runMessageReminders, sendMessage, setMessageEmails, startConversation } from "@/lib/services/messaging";
import type { AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let paul: AccessContext;
const META = { ip: "203.0.113.60", userAgent: "vitest" };
const outbox = () => db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.kind, "messages_non_lus"));
const later = (min: number) => new Date(Date.now() + min * 60_000);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Messages");
  const r = await inviteMember(A.ctx, { name: "Paul Gérant", email: "paul.msg@test.local", role: "manager", allEstablishments: true });
  paul = (await loadAccessContext((await acceptInvite(r.token!, "UnTresBonMotDePasse-42", META)).userId, A.org.id))!;
});
afterAll(async () => { await pool.end(); });

describe("rappel des messages non lus", () => {
  it("sans boîte d'envoi rien ne part ; avec boîte, un seul e-mail après 30 min, sans le contenu, en journée", async () => {
    const c = await startConversation(A.ctx, { userIds: [paul.userId] });
    await sendMessage(A.ctx, c, "Contenu confidentiel : livraison demain 7h");
    await sendMessage(A.ctx, c, "Et le frigo 2 ?");
    expect(await runMessageReminders(later(31), 10)).toEqual({ sent: 0 });
    await db.insert(schema.integrationConnections).values({ organizationId: A.ctx.organizationId, provider: "gmail", status: "connected", secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "resto.test@example.com", senderName: "Le Bistrot", appUrl: "https://altair.example" } });
    await db.update(schema.conversationMembers).set({ notifiedAt: null });
    expect(await runMessageReminders(later(10), 10)).toEqual({ sent: 0 });
    expect(await runMessageReminders(later(31), 23)).toEqual({ sent: 0 });
    expect(await runMessageReminders(later(31), 10)).toEqual({ sent: 1 });
    const [m] = await outbox();
    expect(m!.toEmail).toBe("paul.msg@test.local");
    expect(m!.subject).toBe("2 messages non lus dans ALTAIR");
    expect(m!.text).toContain("de Messages");
    expect(m!.text).not.toContain("confidentiel");
    expect(await runMessageReminders(later(45), 10)).toEqual({ sent: 0 });
  });

  it("un nouveau message relance une fois ; lu ou désactivé : plus de rappel", async () => {
    const c = (await db.select({ id: schema.conversations.id }).from(schema.conversations).where(eq(schema.conversations.organizationId, A.org.id)))[0]!.id;
    await sendMessage(A.ctx, c, "Nouveau");
    expect(await runMessageReminders(later(61), 10)).toEqual({ sent: 1 });
    await sendMessage(A.ctx, c, "Encore");
    await getConversation(paul, c);
    expect(await runMessageReminders(later(120), 10)).toEqual({ sent: 0 });
    await sendMessage(A.ctx, c, "Toujours");
    await setMessageEmails(paul, false);
    expect(await getMessageEmails(paul)).toBe(false);
    expect(await runMessageReminders(later(180), 10)).toEqual({ sent: 0 });
    expect(await outbox()).toHaveLength(2);
  });
});
