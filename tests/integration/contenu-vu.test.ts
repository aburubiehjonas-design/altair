/** Contenu vu avant d'agir, audit 360° tour 10 (C04-060 à C04-062) : jamais envoyé, validé ni écrasé sans avoir été relu. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { versionActualite, versionCampagne, versionPublication } from "@/lib/marketing/version-vue";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createCustomer, setConsent } from "@/lib/services/reservations/customers";
import { createCampaign, getCampaign, sendCampaign, updateCampaign } from "@/lib/services/marketing/marketing";
import { approvePost, getPost, updatePost } from "@/lib/services/marketing/social";
import {
  approveGooglePost,
  getGooglePost,
  publishGooglePostNow,
  updateGooglePost,
} from "@/lib/services/marketing/google-posts";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const TODAY = todayParis();
const LATER = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000 + 5 * 86_400_000);
const local = (d: Date) => d.toLocaleString("sv-SE", { timeZone: "Europe/Paris" }).slice(0, 16).replace(" ", "T");
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const draft = (o: Record<string, string> = {}) => ({
  establishmentId: est,
  title: "Carte d'hiver",
  segment: "accord",
  subject: "Notre carte d'hiver",
  body: "Nouvelle carte vendredi.",
  ...o,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Contenu vu");
  const co = await createCompany(A.ctx, { legalName: "Vu SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Vu" })).id;
  const c = await createCustomer(A.ctx, { lastName: "Fictif", email: "client@example.com" });
  await setConsent(A.ctx, c.id, { email: true, sms: false, source: "ecrit" });
  await db.insert(schema.integrationConnections).values({
    organizationId: A.ctx.organizationId,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "resto.test@example.com", senderName: "Le Vu", appUrl: "https://altair.example" },
  });
});
afterAll(async () => {
  await pool.end();
});

describe("Contenu vu avant d'agir", () => {
  it("newsletter réécrite pendant la relecture : l'envoi est refusé, puis part après relecture", async () => {
    const c = await createCampaign(A.ctx, draft());
    const lue = versionCampagne(await getCampaign(A.ctx, c.id, TODAY));
    await updateCampaign(A.ctx, c.id, draft({ subject: "Objet du collègue" }), undefined, lue);
    await expect(sendCampaign(A.ctx, c.id, TODAY, undefined, lue)).rejects.toThrow(/rien n'est parti/);
    // Le second formulaire ouvert n'efface pas le texte du collègue.
    await expect(
      updateCampaign(A.ctx, c.id, draft({ body: "Autre texte écrit en même temps." }), undefined, lue),
    ).rejects.toThrow(/rien n'est enregistré/);
    expect(await getCampaign(A.ctx, c.id, TODAY)).toMatchObject({ status: "brouillon", subject: "Objet du collègue" });
    // Le même enregistrement renvoyé après une coupure passe sans message.
    await updateCampaign(A.ctx, c.id, draft({ subject: "Objet du collègue" }), undefined, lue);
    const relue = versionCampagne(await getCampaign(A.ctx, c.id, TODAY));
    // Deux envois au même instant : un seul part, l'autre le dit clairement.
    const r = await Promise.allSettled([
      sendCampaign(A.ctx, c.id, TODAY, undefined, relue),
      sendCampaign(A.ctx, c.id, TODAY, undefined, relue),
    ]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(String((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason)).toMatch(/déjà envoyée/);
    const mails = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.kind, "campagne"));
    expect(mails).toHaveLength(1);
  });

  it("publication Instagram et Facebook : validation et modification refusées si le texte a changé", async () => {
    const [p] = await db
      .insert(schema.socialPosts)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        source: "photo",
        networks: ["instagram", "facebook"],
        caption: "Texte proposé",
        scheduledAt: LATER,
        status: "a_valider",
        publicToken: "a".repeat(48),
      })
      .returning();
    const lue = versionPublication(await getPost(A.ctx, p!.id));
    const input = { networks: ["instagram", "facebook"], caption: "Texte du collègue", scheduledAt: local(LATER) };
    await updatePost(A.ctx, p!.id, input, undefined, undefined, lue);
    await expect(approvePost(A.ctx, p!.id, undefined, lue)).rejects.toThrow(/rien n'est parti/);
    await expect(
      updatePost(A.ctx, p!.id, { ...input, caption: "Troisième texte" }, undefined, undefined, lue),
    ).rejects.toThrow(/rien n'est enregistré/);
    await updatePost(A.ctx, p!.id, input, undefined, undefined, lue);
    const relue = await getPost(A.ctx, p!.id);
    expect(relue).toMatchObject({ caption: "Texte du collègue", status: "a_valider" });
    await approvePost(A.ctx, p!.id, undefined, versionPublication(relue));
    expect((await getPost(A.ctx, p!.id)).status).toBe("planifie");
  });

  it("actualité Google : validation, publication et modification refusées si le texte a changé", async () => {
    const [p] = await db
      .insert(schema.googlePosts)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        source: "saison",
        generator: "modele",
        summary: "Une belle carte de saison vous attend.",
        scheduledFor: LATER,
        status: "brouillon",
        publicToken: "b".repeat(48),
      })
      .returning();
    const lue = versionActualite(await getGooglePost(A.ctx, p!.id));
    const input = { topicType: "STANDARD" as const, summary: "Le texte du collègue.", scheduledFor: local(LATER) };
    await updateGooglePost(A.ctx, p!.id, input, undefined, undefined, lue);
    await expect(approveGooglePost(A.ctx, p!.id, undefined, undefined, lue)).rejects.toThrow(/rien n'est parti/);
    await expect(publishGooglePostNow(A.ctx, p!.id, undefined, undefined, lue)).rejects.toThrow(/rien n'est parti/);
    await expect(
      updateGooglePost(A.ctx, p!.id, { ...input, summary: "Un troisième texte." }, undefined, undefined, lue),
    ).rejects.toThrow(/rien n'est enregistré/);
    const relue = await getGooglePost(A.ctx, p!.id);
    expect(relue).toMatchObject({ summary: "Le texte du collègue.", status: "brouillon" });
    await approveGooglePost(A.ctx, p!.id, undefined, undefined, versionActualite(relue));
    expect((await getGooglePost(A.ctx, p!.id)).status).toBe("planifie");
  });
});
