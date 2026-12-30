import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { segmentLabel } from "@/lib/marketing/rules";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createCustomer, setConsent } from "@/lib/services/reservations/customers";
import {
  createCampaign,
  duplicateCampaign,
  getCampaign,
  listCampaigns,
  sendCampaign,
  suiteCampaign,
  updateCampaign,
} from "@/lib/services/marketing/marketing";
import { stopCampaign } from "@/lib/services/marketing/newsletter-renvoi";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Newsletter finie en plusieurs jours, ou après un arrêt, sans récrire à ceux qui l'ont reçue (C04-435). */
const O = schema.emailOutbox;
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;

const adresses = async (...ids: string[]) =>
  (
    await db
      .select({ email: schema.campaignRecipients.email })
      .from(schema.campaignRecipients)
      .where(inArray(schema.campaignRecipients.campaignId, ids))
  )
    .map((r) => r.email.split(".")[0])
    .sort();
const nouvelle = async (title: string, segment = "accord") =>
  (
    await createCampaign(A.ctx, {
      establishmentId: est,
      title,
      segment,
      subject: title,
      body: "Bonjour {prénom}, voici l'essai.",
      smsText: "Essai",
    })
  ).id;
const envoyer = (id: string, premiers?: number) =>
  sendCampaign(A.ctx, id, TODAY, undefined, undefined, undefined, premiers);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Suite");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Suite SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Suite" })).id;
  const mois = TODAY.slice(5);
  for (const k of ["ana", "bob", "cleo", "dan", "eve"]) {
    const c = await createCustomer(A.ctx, { lastName: `Test ${k}`, firstName: k, email: `${k}.test@example.com` });
    await setConsent(A.ctx, c.id, { email: true, sms: false, tracking: false, source: "ecrit" });
    await db
      .update(schema.customers)
      .set({ birthday: `1990-${mois === "02-29" ? "02-28" : mois}` })
      .where(eq(schema.customers.id, c.id));
  }
  await db.insert(schema.integrationConnections).values({
    organizationId: A.ctx.organizationId,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "resto.test@example.com", senderName: "La Suite", appUrl: "https://altair.example" },
  });
});
afterAll(async () => {
  await pool.end();
});

describe("newsletter en plusieurs jours", () => {
  it("les premiers la reçoivent, un brouillon attend pour les autres, personne ne la reçoit deux fois", async () => {
    const id = await nouvelle("Grande liste");
    expect(await getCampaign(A.ctx, id, TODAY)).toMatchObject({ audienceCount: 5, possibles: 400, restants: 0 });
    expect(await envoyer(id, 2)).toMatchObject({ recipients: 2, left: 3 });
    expect(await getCampaign(A.ctx, id, TODAY)).toMatchObject({ recipientsCount: 2, restants: 3 });

    const suite = (await listCampaigns(A.ctx, est)).rows.find((c) => c.status === "brouillon")!;
    expect(suite).toMatchObject({ title: "Grande liste (suite)", subject: "Grande liste", smsText: null });
    expect(segmentLabel(suite.segment)).toBe(`${segmentLabel("accord")}, sauf ceux qui l'ont déjà reçue`);
    // Demandée aussi depuis la page : le même brouillon, pas un second.
    expect((await suiteCampaign(A.ctx, id, TODAY)).id).toBe(suite.id);
    // Modifiée, elle garde ses destinataires.
    await updateCampaign(A.ctx, suite.id, { ...suite, subject: "Grande liste, corrigée" });
    expect(await getCampaign(A.ctx, suite.id, TODAY)).toMatchObject({ audienceCount: 3 });

    expect(await envoyer(suite.id, 2)).toMatchObject({ recipients: 2, left: 1 });
    const fin = (await listCampaigns(A.ctx, est)).rows.find((c) => c.status === "brouillon")!;
    expect(fin.title).toBe("Grande liste (suite)");
    expect(await envoyer(fin.id)).toMatchObject({ recipients: 1, left: 0 });
    expect(await adresses(id, suite.id, fin.id)).toEqual(["ana", "bob", "cleo", "dan", "eve"]);
    expect(await getCampaign(A.ctx, id, TODAY)).toMatchObject({ restants: 0 });
    await expect(suiteCampaign(A.ctx, id, TODAY)).rejects.toThrow(/déjà reçu/);
  });

  it("deux suites envoyées au même instant n'écrivent qu'une fois à chacun", async () => {
    const id = await nouvelle("Même instant");
    await envoyer(id, 1);
    const suite = await suiteCampaign(A.ctx, id, TODAY);
    const { id: jumelle } = await createCampaign(A.ctx, { ...suite, title: "Jumelle" });
    const r = await Promise.allSettled([envoyer(suite.id), envoyer(jumelle)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await adresses(id, suite.id, jumelle)).toEqual(["ana", "bob", "cleo", "dan", "eve"]);
  });

  it("arrêtée en route : la suite n'écrit qu'aux clients retirés de la file", async () => {
    const id = await nouvelle("Arrêtée");
    await envoyer(id);
    const [parti] = await db
      .select()
      .from(O)
      .where(and(eq(O.organizationId, A.ctx.organizationId), eq(O.subject, "Arrêtée")));
    await db.update(O).set({ status: "envoye", sentAt: new Date() }).where(eq(O.id, parti!.id));
    expect(await stopCampaign(A.ctx, id)).toMatchObject({ stopped: 4, draft: false });
    expect(await getCampaign(A.ctx, id, TODAY)).toMatchObject({ restants: 4 });
    const suite = await suiteCampaign(A.ctx, id, TODAY);
    await envoyer(suite.id);
    expect(await adresses(suite.id)).not.toContain(parti!.toEmail.split(".")[0]);
    expect(await adresses(id, suite.id)).toHaveLength(5);
  });

  it("une suite d'anniversaire compte comme une invitation d'anniversaire", async () => {
    const id = await nouvelle("Anniversaires", "anniversaire");
    await envoyer(id, 2);
    const autre = await nouvelle("Encore", "anniversaire");
    expect(await getCampaign(A.ctx, autre, TODAY)).toMatchObject({ audienceCount: 3 });
    await envoyer((await suiteCampaign(A.ctx, id, TODAY)).id);
    expect(await getCampaign(A.ctx, autre, TODAY)).toMatchObject({ audienceCount: 0 });
  });

  it("copie d'une suite : une nouvelle newsletter, pour tout le groupe de départ (C04-439)", async () => {
    const id = await nouvelle("À copier");
    await envoyer(id, 2);
    const copie = await duplicateCampaign(A.ctx, (await suiteCampaign(A.ctx, id, TODAY)).id);
    expect(copie).toMatchObject({ title: "À copier (copie)", segment: "accord" });
    expect(await getCampaign(A.ctx, copie.id, TODAY)).toMatchObject({ audienceCount: 5 });
  });

  it("envoi complet : un client ajouté ensuite n'est pas dit oublié (C04-440)", async () => {
    const id = await nouvelle("Complète");
    await envoyer(id);
    const c = await createCustomer(A.ctx, { lastName: "Test fay", email: "fay.test@example.com" });
    await setConsent(A.ctx, c.id, { email: true, sms: false, tracking: false, source: "ecrit" });
    expect(await getCampaign(A.ctx, id, TODAY)).toMatchObject({ restants: 0 });
  });

  it("refuse un brouillon, un autre restaurant et une personne sans le droit", async () => {
    const id = await nouvelle("Refus");
    await expect(suiteCampaign(A.ctx, id, TODAY)).rejects.toThrow(/pas encore envoyée/);
    await expect(suiteCampaign(B.ctx, id, TODAY)).rejects.toThrow(/introuvable/);
    await expect(suiteCampaign({ ...A.ctx, role: "viewer" }, id, TODAY)).rejects.toThrow(PermissionDeniedError);
  });
});

describe("liste des newsletters (C04-446)", () => {
  it("les plus anciennes, brouillons compris, restent sur une page suivante", async () => {
    const co = await createCompany(B.ctx, { legalName: "Voisin SAS" });
    const e = await createEstablishment(B.ctx, { companyId: co.id, name: "Le Voisin" });
    await db.insert(schema.marketingCampaigns).values(
      Array.from({ length: 205 }, (_, i) => ({
        organizationId: B.ctx.organizationId,
        establishmentId: e.id,
        title: `Envoi ${i}`,
        segment: "accord",
        subject: "Essai",
        body: "Bonjour",
        createdBy: B.ctx.userId,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
      })),
    );
    const vues = new Set<string>();
    const { pages, rows } = await listCampaigns(B.ctx, e.id);
    expect(rows[0]!.title).toBe("Envoi 204");
    for (let n = 1; n <= pages; n++) for (const c of (await listCampaigns(B.ctx, e.id, n)).rows) vues.add(c.title);
    expect(vues.size).toBe(205);
    // Page tapée à la main, trop loin : la dernière, jamais une liste vide.
    const fin = await listCampaigns(B.ctx, e.id, 999);
    expect([fin.page, fin.rows.at(-1)!.title]).toEqual([pages, "Envoi 0"]);
    expect(await listCampaigns(A.ctx, est, 0)).toMatchObject({ page: 1 });
  });
});
