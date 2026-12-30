import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createCustomer, getCustomer, setConsent } from "@/lib/services/reservations/customers";
import {
  createCampaign,
  deleteCampaign,
  duplicateCampaign,
  getCampaign,
  listCampaigns,
  segmentCounts,
  sendCampaign,
  sendTest,
  unsubscribe,
  unsubscribeInfo,
  updateCampaign,
} from "@/lib/services/marketing/marketing";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";
import { GET as unsubscribeGet, POST as unsubscribePost } from "@/app/api/desabonnement/route";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TODAY = "2026-11-28";
const ids: Record<string, string> = {};
const draft = () => ({
  establishmentId: est,
  title: "Carte d'hiver",
  segment: "accord",
  subject: "{prénom}, notre carte d'hiver",
  body: "Bonjour {prénom},\n\nNouvelle carte vendredi.",
});

async function visit(customerId: string, day: string, status = "terminee", createdAt?: Date) {
  const at = new Date(`${day}T19:00:00Z`);
  await db.insert(schema.reservations).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    customerId,
    day,
    time: "20:00",
    startsAt: at,
    endsAt: new Date(at.getTime() + 7_200_000),
    covers: 2,
    status,
    name: "Client test",
    createdBy: A.ctx.userId,
    ...(createdAt ? { createdAt } : {}),
  });
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Marketing");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Bistrot SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  const mk = async (k: string, extra: Record<string, unknown>, consent: boolean) => {
    const c = await createCustomer(A.ctx, { lastName: `Test ${k}`, ...extra });
    if (consent) await setConsent(A.ctx, c.id, { email: true, sms: false, source: "ecrit" });
    ids[k] = c.id;
  };
  await mk("habitue", { firstName: "Léa", email: "lea.test@example.com", vip: true }, true);
  await mk("ancien", { firstName: "Marc", email: "marc.test@example.com" }, true);
  await mk("sansAccord", { firstName: "Zoé", email: "zoe.test@example.com" }, false);
  await mk("sansMail", { firstName: "Paul" }, false);
  await mk("anniv", { email: "anniv.test@example.com", birthday: "1990-12-05" }, true);
  for (const d of ["2026-09-01", "2026-10-01", "2026-11-01"]) await visit(ids.habitue!, d);
  await visit(ids.ancien!, "2026-06-01");
});
afterAll(async () => {
  await pool.end();
});

describe("campagnes e-mail", () => {
  it("segments : uniquement les clients d'accord avec une adresse", async () => {
    expect(await segmentCounts(A.ctx, est, TODAY)).toEqual({
      accord: 3,
      vip: 1,
      habitues: 1,
      inactifs: 1,
      nouveaux: 0,
      anniversaire: 1,
      recompense: 0,
      presque: 0,
    });
    await expect(segmentCounts(B.ctx, est, TODAY)).rejects.toThrow(PermissionDeniedError);
  });

  it("brouillon : création, modification, droits, suppression", async () => {
    await expect(createCampaign({ ...A.ctx, role: "viewer" }, draft())).rejects.toThrow(PermissionDeniedError);
    await expect(createCampaign(B.ctx, draft())).rejects.toThrow(PermissionDeniedError);
    await expect(createCampaign(A.ctx, { ...draft(), segment: "tout_le_monde" })).rejects.toThrow(/destinataires/);
    const c = await createCampaign(A.ctx, draft());
    await updateCampaign(A.ctx, c.id, { ...draft(), segment: "habitues" });
    const g = await getCampaign(A.ctx, c.id, TODAY);
    expect(g).toMatchObject({ segment: "habitues", audienceCount: 1, status: "brouillon" });
    expect(g.preview).toContain("Bonjour Camille,");
    await expect(getCampaign(B.ctx, c.id, TODAY)).rejects.toThrow(/introuvable/);
    const copy = await duplicateCampaign(A.ctx, c.id);
    await deleteCampaign(A.ctx, copy.id);
    expect((await listCampaigns(A.ctx, "all")).rows.map((x) => [x.id, x.delivery])).toEqual([[c.id, null]]);
  });

  it("envoi : refusé sans boîte, puis une seule fois, personnalisé, avec désabonnement", async () => {
    const [c] = (await listCampaigns(A.ctx, "all")).rows;
    await updateCampaign(A.ctx, c!.id, draft());
    await expect(sendCampaign(A.ctx, c!.id, TODAY)).rejects.toThrow(/Boîte d'envoi/);
    await db.insert(schema.integrationConnections).values({
      organizationId: A.ctx.organizationId,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "resto.test@example.com", senderName: "Le Bistrot", appUrl: "https://altair.example" },
    });
    await sendTest(A.ctx, c!.id, "moi@example.com");
    expect(await sendCampaign(A.ctx, c!.id, TODAY)).toEqual({ recipients: 3, heldUntil: null, left: 0 });
    await expect(sendCampaign(A.ctx, c!.id, TODAY)).rejects.toThrow(/déjà envoyée/);
    await expect(updateCampaign(A.ctx, c!.id, draft())).rejects.toThrow(/déjà envoyée/);
    await expect(deleteCampaign(A.ctx, c!.id)).rejects.toThrow(/historique/);
    const mails = await db
      .select()
      .from(schema.emailOutbox)
      .where(and(eq(schema.emailOutbox.organizationId, A.ctx.organizationId), eq(schema.emailOutbox.kind, "campagne")));
    expect(mails.map((m) => m.toEmail).sort()).toEqual([
      "anniv.test@example.com",
      "lea.test@example.com",
      "marc.test@example.com",
    ]);
    // La liste dit où en est l'envoi, comme la page de la campagne (C04-262).
    const sending = async () => (await listCampaigns(A.ctx, "all")).rows.find((x) => x.id === c!.id)!.delivery;
    expect(await sending()).toEqual({ pending: 3, failed: 0, resendable: 0 });
    await db.update(schema.emailOutbox).set({ status: "echec" }).where(eq(schema.emailOutbox.id, mails[0]!.id));
    expect(await sending()).toEqual({ pending: 2, failed: 1, resendable: 1 });
    expect((await getCampaign(A.ctx, c!.id, TODAY)).delivery).toEqual({ pending: 2, failed: 1, resendable: 1 });
    const lea = mails.find((m) => m.toEmail === "lea.test@example.com")!;
    expect(lea.subject).toBe("Léa, notre carte d'hiver");
    expect(mails.find((m) => m.toEmail === "anniv.test@example.com")!.text.startsWith("Bonjour,")).toBe(true);
    const token = decodeURIComponent(/desabonnement#jeton=([\w-]+)/.exec(lea.text)![1]!);
    const recipients = await db
      .select()
      .from(schema.campaignRecipients)
      .where(eq(schema.campaignRecipients.campaignId, c!.id));
    expect(recipients.every((r) => r.unsubscribeTokenHash !== token && r.unsubscribeTokenHash.length === 64)).toBe(
      true,
    );
    // Désabonnement en un clic (en-têtes List-Unsubscribe) : seulement pour l'envoi réel.
    expect(lea.listUnsubscribe).toBe(`https://altair.example/api/desabonnement?jeton=${encodeURIComponent(token)}`);
    const testMail = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.kind, "campagne_test"));
    expect(testMail[0]!.listUnsubscribe).toBeNull();
    const marc = mails.find((m) => m.toEmail === "marc.test@example.com")!;
    const get = await unsubscribeGet(new Request(marc.listUnsubscribe!));
    expect(get.status).toBe(303);
    expect(get.headers.get("location")).toMatch(/^\/desabonnement#jeton=/);
    const post = await unsubscribePost(
      new Request(marc.listUnsubscribe!, { method: "POST", body: "List-Unsubscribe=One-Click" }),
    );
    expect(post.status).toBe(200);
    expect(
      (await unsubscribePost(new Request("https://altair.example/api/desabonnement?jeton=faux", { method: "POST" })))
        .status,
    ).toBe(200);

    // Résultats : une réservation de Léa prise après l'envoi compte, une réservation antérieure non.
    await visit(ids.habitue!, "2026-12-10", "confirmee", new Date(Date.now() + 60_000));
    // Une réservation annulée n'est pas un résultat de la campagne.
    await visit(ids.habitue!, "2026-12-11", "annulee", new Date(Date.now() + 60_000));
    const r = await getCampaign(A.ctx, c!.id, TODAY);
    expect(r.results).toMatchObject({ bookings: 1, covers: 2, honored: 0, unsubscribed: 1 });

    expect(await unsubscribeInfo(token)).toEqual({ establishment: "Le Bistrot", done: false, measured: false });
    expect(await unsubscribe(token)).toBe(true);
    expect(await unsubscribe(token)).toBe(true);
    expect(await unsubscribe("faux")).toBe(false);
    expect(await unsubscribeInfo(token)).toEqual({ establishment: "Le Bistrot", done: true, measured: false });
    const fiche = await getCustomer(A.ctx, ids.habitue!, TODAY);
    expect(fiche.customer).toMatchObject({ consentEmail: false, consentSource: "desabonnement" });
    // Léa (lien) et Marc (un clic).
    expect((await getCampaign(A.ctx, c!.id, TODAY)).results!.unsubscribed).toBe(2);
    expect((await segmentCounts(A.ctx, est, TODAY)).accord).toBe(1);
  });

  it("jamais d'envoi pour l'organisation de démonstration", async () => {
    await db
      .update(schema.organizations)
      .set({ isDemo: true })
      .where(eq(schema.organizations.id, A.ctx.organizationId));
    const c = await createCampaign(A.ctx, draft());
    await expect(sendCampaign(A.ctx, c.id, TODAY)).rejects.toThrow(/démonstration/);
  });
});
