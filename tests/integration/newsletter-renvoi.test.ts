import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { ADDRESS_REFUSED, MESSAGE_BLOCKED } from "@/lib/mail/refus";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createCustomer, setConsent } from "@/lib/services/reservations/customers";
import { createCampaign, getCampaign, sendCampaign } from "@/lib/services/marketing/marketing";
import { resendCampaign, stopCampaign, unsentCampaigns } from "@/lib/services/marketing/newsletter-renvoi";
import { marketingToday } from "@/lib/services/marketing/today";
import { PAST_REASON, dropPastMails } from "@/lib/services/core/mail-perimes";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Newsletter dont des e-mails ne sont pas partis (C04-276). */
const O = schema.emailOutbox;
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, camp: string;

const mails = () =>
  db
    .select()
    .from(O)
    .where(and(eq(O.organizationId, A.ctx.organizationId), eq(O.kind, "campagne")));
const set = (to: string, v: Partial<typeof O.$inferInsert>) =>
  db
    .update(O)
    .set(v)
    .where(and(eq(O.organizationId, A.ctx.organizationId), eq(O.toEmail, to)));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Renvoi");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Renvoi SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Renvoi" })).id;
  for (const k of ["ana", "bob", "cleo", "dan"]) {
    const c = await createCustomer(A.ctx, { lastName: `Test ${k}`, firstName: k, email: `${k}.test@example.com` });
    await setConsent(A.ctx, c.id, { email: true, sms: false, tracking: false, source: "ecrit" });
  }
  await db.insert(schema.integrationConnections).values({
    organizationId: A.ctx.organizationId,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "resto.test@example.com", senderName: "Le Renvoi", appUrl: "https://altair.example" },
  });
  camp = (
    await createCampaign(A.ctx, {
      establishmentId: est,
      title: "Menu de fête",
      segment: "accord",
      subject: "Menu de fête",
      body: "Bonjour {prénom}, notre menu de fête est prêt.",
    })
  ).id;
  await sendCampaign(A.ctx, camp, TODAY);
});
afterAll(async () => {
  await pool.end();
});

describe("newsletter non partie : dite, puis renvoyée", () => {
  it("rien à dire tant que l'envoi est en cours", async () => {
    expect(await unsentCampaigns(A.ctx, est)).toEqual([]);
    await expect(resendCampaign(A.ctx, camp)).rejects.toThrow(/Plus aucun e-mail/);
  });

  it("compte les e-mails qui peuvent repartir, pas les adresses refusées", async () => {
    await set("ana.test@example.com", { status: "envoye", sentAt: new Date() });
    await set("bob.test@example.com", { status: "echec", lastError: "Boîte déliée avant l'envoi" });
    await set("cleo.test@example.com", { status: "echec", lastError: null });
    await set("dan.test@example.com", { status: "echec", lastError: ADDRESS_REFUSED });
    expect((await getCampaign(A.ctx, camp, TODAY)).delivery).toEqual({ pending: 0, failed: 3, resendable: 2 });
    expect(await unsentCampaigns(A.ctx, est)).toEqual([{ id: camp, title: "Menu de fête", unsent: 2, blocked: false }]);
    expect((await marketingToday(A.ctx, est, TODAY)).alerts).toContainEqual({
      tone: "danger",
      text: "Newsletter « Menu de fête » : 2 e-mails non partis, à renvoyer.",
      href: `/marketing/${camp}`,
    });
    // Passé 7 jours, le renvoi n'est plus possible : plus rien n'est annoncé.
    expect(await unsentCampaigns(A.ctx, est, new Date(Date.now() + 8 * 86_400_000))).toEqual([]);
  });

  it("refuse un autre restaurant et une personne sans le droit", async () => {
    await expect(resendCampaign(B.ctx, camp)).rejects.toThrow(/introuvable/);
    await expect(resendCampaign(A.ctx, "x")).rejects.toThrow(/introuvable/);
    await expect(resendCampaign({ ...A.ctx, role: "viewer" }, camp)).rejects.toThrow(PermissionDeniedError);
  });

  it("respecte la limite de Gmail du jour", async () => {
    await db.insert(O).values(
      Array.from({ length: 449 }, (_, i) => ({
        organizationId: A.ctx.organizationId,
        kind: "limite",
        toEmail: `n${i}.test@example.com`,
        subject: "Essai",
        text: "Essai",
        status: "envoye",
        sentAt: new Date(),
      })),
    );
    await expect(resendCampaign(A.ctx, camp)).rejects.toThrow(/Limite d'envoi de Gmail/);
    // Écrits il y a trois jours et renvoyés aujourd'hui : Gmail les compte, une nouvelle newsletter aussi (C04-423).
    await db
      .update(O)
      .set({ createdAt: new Date(Date.now() - 3 * 86_400_000) })
      .where(eq(O.kind, "limite"));
    const autre = await createCampaign(A.ctx, {
      establishmentId: est,
      title: "Galette",
      segment: "accord",
      subject: "Galette",
      body: "Bonjour {prénom}, la galette est là.",
    });
    await expect(sendCampaign(A.ctx, autre.id, TODAY)).rejects.toThrow(/Limite d'envoi de Gmail/);
    await db.delete(O).where(eq(O.kind, "limite"));
  });

  it("C04-441 : renvoie ce que la journée permet, le reste attend demain", async () => {
    await db.insert(O).values(
      Array.from({ length: 448 }, (_, i) => ({
        organizationId: A.ctx.organizationId,
        kind: "limite",
        toEmail: `n${i}.test@example.com`,
        subject: "Essai",
        text: "Essai",
        status: "envoye",
        sentAt: new Date(),
      })),
    );
    expect(await resendCampaign(A.ctx, camp)).toEqual({ requeued: 1, left: 1 });
    expect((await getCampaign(A.ctx, camp, TODAY)).delivery).toMatchObject({ pending: 1, resendable: 1 });
    await db.delete(O).where(eq(O.kind, "limite"));
    const enFile = (await mails()).filter((m) => m.status === "en_attente");
    await db.update(O).set({ status: "echec", lastError: "Boîte déliée avant l'envoi" }).where(eq(O.id, enFile[0]!.id));
  });

  it("remet en file seulement ceux-là, une fois", async () => {
    expect(await resendCampaign(A.ctx, camp)).toEqual({ requeued: 2, left: 0 });
    const state = Object.fromEntries((await mails()).map((m) => [m.toEmail.split(".")[0], m.status]));
    expect(state).toEqual({ ana: "envoye", bob: "en_attente", cleo: "en_attente", dan: "echec" });
    await expect(resendCampaign(A.ctx, camp)).rejects.toThrow(/Plus aucun e-mail/);
    expect(await unsentCampaigns(A.ctx, est)).toEqual([]);
  });

  it("boîte Gmail refusée : les e-mails en file sont dits aussi, et le renvoi est refusé (C04-279)", async () => {
    const I = schema.integrationConnections;
    await db.update(I).set({ status: "error" }).where(eq(I.organizationId, A.ctx.organizationId));
    expect(await unsentCampaigns(A.ctx, est)).toEqual([{ id: camp, title: "Menu de fête", unsent: 2, blocked: true }]);
    expect((await marketingToday(A.ctx, est, TODAY)).alerts.map((a) => a.text)).toContain(
      "Newsletter « Menu de fête » : 2 e-mails non partis, boîte Gmail à relier.",
    );
    await expect(resendCampaign(A.ctx, camp)).rejects.toThrow(/Boîte d'envoi non configurée/);
  });

  it("C07-222 : boîte reliée des jours plus tard, la newsletter attend une personne au lieu de partir d'un coup", async () => {
    const jours = (n: number) => new Date(Date.now() + n * 86_400_000);
    await dropPastMails(A.ctx.organizationId, db, jours(1));
    expect((await mails()).filter((m) => m.status === "en_attente")).toHaveLength(2);
    await dropPastMails(A.ctx.organizationId, db, jours(3));
    expect((await mails()).filter((m) => m.lastError === PAST_REASON.campaign)).toHaveLength(2);
    const I = schema.integrationConnections;
    await db.update(I).set({ status: "connected" }).where(eq(I.organizationId, A.ctx.organizationId));
    // Renvoyée d'un geste, elle repart vraiment.
    expect(await resendCampaign(A.ctx, camp, db, jours(3))).toEqual({ requeued: 2, left: 0 });
    expect(await dropPastMails(A.ctx.organizationId, db, jours(3))).toBe(0);
    expect((await mails()).filter((m) => m.status === "en_attente")).toHaveLength(2);
  });
});

describe("newsletter suivante", () => {
  const suivante = (title: string) =>
    createCampaign(A.ctx, {
      establishmentId: est,
      title,
      segment: "accord",
      subject: title,
      body: "Bonjour {prénom}, voici la suite.",
    });

  it("C07-238 : une adresse refusée par Gmail n'est plus écrite, et c'est dit", async () => {
    await set("dan.test@example.com", { status: "echec", lastError: ADDRESS_REFUSED });
    const c = await suivante("Brunch");
    expect(await getCampaign(A.ctx, c.id, TODAY)).toMatchObject({ audienceCount: 3, refusedCount: 1 });
    // Un message bloqué n'accuse pas l'adresse.
    await set("dan.test@example.com", { lastError: MESSAGE_BLOCKED });
    expect(await getCampaign(A.ctx, c.id, TODAY)).toMatchObject({ audienceCount: 4, refusedCount: 0 });
    // Refus ancien : l'adresse est essayée de nouveau.
    await set("dan.test@example.com", {
      lastError: ADDRESS_REFUSED,
      createdAt: new Date(Date.now() - 91 * 86_400_000),
    });
    expect(await getCampaign(A.ctx, c.id, TODAY)).toMatchObject({ audienceCount: 4, refusedCount: 0 });
    // Un e-mail passé depuis le refus rouvre l'envoi.
    await set("dan.test@example.com", { createdAt: new Date(Date.now() - 86_400_000) });
    expect(await getCampaign(A.ctx, c.id, TODAY)).toMatchObject({ audienceCount: 3 });
    await db.insert(O).values({
      organizationId: A.ctx.organizationId,
      kind: "reservation_confirmee",
      toEmail: "dan.test@example.com",
      subject: "Essai",
      text: "Essai",
      status: "envoye",
      sentAt: new Date(),
    });
    expect(await getCampaign(A.ctx, c.id, TODAY)).toMatchObject({ audienceCount: 4, refusedCount: 0 });
  });

  it("C07-239 : validée après le service, elle attend 9 h", async () => {
    vi.stubEnv("ALTAIR_PUSH_NIGHT", "on");
    try {
      const c = await suivante("Soirée jazz");
      const nuit = new Date("2026-12-29T23:40:00Z");
      const r = await sendCampaign(A.ctx, c.id, TODAY, db, undefined, nuit);
      expect(r).toEqual({ recipients: 4, heldUntil: new Date("2026-12-30T08:00:00Z"), left: 0 });
      const partis = await db
        .select()
        .from(O)
        .where(and(eq(O.subject, "Soirée jazz"), eq(O.kind, "campagne")));
      expect(partis.map((m) => m.nextAttemptAt?.toISOString())).toEqual(Array(4).fill("2026-12-30T08:00:00.000Z"));
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("newsletter arrêtée avant son départ (C04-428)", () => {
  const nouvelle = async (title: string) => {
    const { id } = await createCampaign(A.ctx, {
      establishmentId: est,
      title,
      segment: "accord",
      subject: title,
      body: "Bonjour {prénom}, voici l'essai.",
    });
    const { recipients } = await sendCampaign(A.ctx, id, TODAY);
    return { id, recipients };
  };
  const file = (subject: string) =>
    db
      .select()
      .from(O)
      .where(and(eq(O.organizationId, A.ctx.organizationId), eq(O.subject, subject)));
  const change = (id: string, v: Partial<typeof O.$inferInsert>) => db.update(O).set(v).where(eq(O.id, id));
  const campagne = async (id: string) =>
    (await db.select().from(schema.marketingCampaigns).where(eq(schema.marketingCampaigns.id, id)))[0]!;

  it("personne ne l'a reçue : elle redevient un brouillon, se corrige et repart", async () => {
    const { id, recipients } = await nouvelle("Arrêtée la nuit");
    expect(recipients).toBeGreaterThan(1);
    // Validée la nuit : départ à une heure ronde, dans moins d'une heure.
    const rond = new Date(Math.ceil(Date.now() / 60_000) * 60_000 + 50 * 60_000);
    for (const m of await file("Arrêtée la nuit")) await change(m.id, { nextAttemptAt: rond });
    await expect(stopCampaign(B.ctx, id)).rejects.toThrow(/introuvable/);
    await expect(stopCampaign({ ...A.ctx, role: "viewer" }, id)).rejects.toThrow(PermissionDeniedError);
    expect(await stopCampaign(A.ctx, id)).toEqual({ stopped: recipients, draft: true, leaving: 0 });
    expect(await file("Arrêtée la nuit")).toEqual([]);
    expect(await campagne(id)).toMatchObject({ status: "brouillon", sentAt: null, recipientsCount: 0 });
    await expect(stopCampaign(A.ctx, id)).rejects.toThrow(/déjà partie/);
    expect(await sendCampaign(A.ctx, id, TODAY)).toMatchObject({ recipients });
    await stopCampaign(A.ctx, id);
  });

  it("déjà partie à un client, un autre en train de partir : seuls les suivants sont retirés", async () => {
    const { id, recipients } = await nouvelle("Arrêtée en route");
    const [parti, enCours] = await file("Arrêtée en route");
    await change(parti!.id, { status: "envoye", sentAt: new Date() });
    await change(enCours!.id, {
      nextAttemptAt: new Date(Math.floor(Date.now() / 60_000) * 60_000 + 58 * 60_000 + 123),
    });
    expect(await stopCampaign(A.ctx, id)).toEqual({ stopped: recipients - 2, draft: false, leaving: 1 });
    expect((await file("Arrêtée en route")).map((m) => m.id).sort()).toEqual([parti!.id, enCours!.id].sort());
    expect(await campagne(id)).toMatchObject({ status: "envoyee", recipientsCount: 2 });
    expect(await db.$count(schema.campaignRecipients, eq(schema.campaignRecipients.campaignId, id))).toBe(2);
    await expect(stopCampaign(A.ctx, id)).rejects.toThrow(/partent en ce moment/);
  });
});
