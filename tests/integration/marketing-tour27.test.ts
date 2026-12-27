import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { seal } from "@/lib/auth/secret-box";
import { deliverOutbox } from "@/lib/services/core/mail-envoi";
import { createCampaign, getCampaign, sendCampaign, unsubscribe } from "@/lib/services/marketing/marketing";
import { marketingToday } from "@/lib/services/marketing/today";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TODAY = "2026-12-24";
const O = schema.emailOutbox;
const before = process.env.ALTAIR_MAIL_TRANSPORT;

beforeAll(async () => {
  process.env.ALTAIR_MAIL_TRANSPORT = "log";
  await resetTestDatabase();
  A = await makeTenant("Tour 27");
  const co = await createCompany(A.ctx, { legalName: "Exemple SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  await db.insert(schema.integrationConnections).values({
    organizationId: A.org.id,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "bistrot@example.com", senderName: "Le Bistrot", appUrl: "https://altair.example" },
  });
  const at = new Date("2026-09-01T10:00:00Z");
  await db.insert(schema.customers).values(
    ["part@example.com", "reste@example.com", "adresse@refus-definitif.invalid"].map((email) => ({
      organizationId: A.org.id,
      lastName: "Essai",
      email,
      consentEmail: true,
      consentAt: at,
      consentEmailAt: at,
      consentEmailSource: "oral" as const,
    })),
  );
});
afterAll(async () => {
  if (before === undefined) delete process.env.ALTAIR_MAIL_TRANSPORT;
  else process.env.ALTAIR_MAIL_TRANSPORT = before;
  await pool.end();
});

const draft = {
  segment: "accord",
  subject: "La carte d'hiver",
  body: "Bonjour {prenom}, la carte d'hiver est arrivée.",
};
const newCampaign = async (title: string) =>
  (await createCampaign(A.ctx, { ...draft, title, establishmentId: est })).id;

describe("newsletter envoyée", () => {
  it("la page dit ce qui reste à envoyer et ce qui n'est pas remis ; un désabonné ne reçoit plus la suite", async () => {
    const first = await newCampaign("Première");
    const second = await newCampaign("Seconde");
    expect((await getCampaign(A.ctx, first, TODAY)).delivery).toBeNull();
    await sendCampaign(A.ctx, first, TODAY);
    await sendCampaign(A.ctx, second, TODAY);
    expect((await getCampaign(A.ctx, first, TODAY)).delivery).toEqual({ pending: 3, failed: 0, resendable: 0 });

    // Désabonnement avec le lien du premier e-mail, avant que la file ne parte.
    const mails = await db
      .select()
      .from(O)
      .where(and(eq(O.organizationId, A.org.id), eq(O.toEmail, "part@example.com")));
    const token = decodeURIComponent(/desabonnement#jeton=([\w-]+)/.exec(mails[0]!.text)![1]!);
    expect(await unsubscribe(token)).toBe(true);

    await deliverOutbox(A.org.id);
    const left = await db
      .select({ to: O.toEmail, status: O.status })
      .from(O)
      .where(and(eq(O.organizationId, A.org.id), inArray(O.kind, ["campagne"])));
    expect(left.filter((m) => m.to === "part@example.com")).toEqual([]);
    expect(left.filter((m) => m.to === "reste@example.com").map((m) => m.status)).toEqual(["envoye", "envoye"]);
    expect((await getCampaign(A.ctx, first, TODAY)).delivery).toEqual({ pending: 0, failed: 1, resendable: 0 });
    expect((await getCampaign(A.ctx, second, TODAY)).delivery).toEqual({ pending: 0, failed: 1, resendable: 0 });
  });
});

describe("Marketing, Aujourd'hui", () => {
  it("des publications oubliées ne cachent pas les prochaines", async () => {
    const NOW = new Date("2026-12-24T12:00:00Z");
    const add = async (status: string, days: number) => {
      const scheduledAt = new Date(NOW.getTime() + days * 86_400_000);
      const [r] = await db
        .insert(schema.socialPosts)
        .values({
          organizationId: A.org.id,
          establishmentId: est,
          source: "manuel",
          networks: ["instagram"],
          caption: "Essai",
          scheduledAt,
          status,
          publicToken: `jeton-${status}-${days}`,
        })
        .returning({ id: schema.socialPosts.id });
      return r!.id;
    };
    await add("a_valider", -5);
    await add("a_valider", -4);
    const late = await add("a_valider", -3);
    const shown = async () => (await marketingToday(A.ctx, est, TODAY, NOW)).posts.map((p) => p.id);
    expect(await shown()).toHaveLength(3);
    const soon = await add("planifie", 1);
    const later = await add("planifie", 2);
    expect(await shown()).toEqual([late, soon, later]);
  });
});
