import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  createReplyTemplate,
  createReplyTemplateFromPreset,
  discardReplyDraft,
  listReplyDrafts,
  prepareReplyDrafts,
  sendReplyDraft,
} from "@/lib/services/marketing/mail-replies";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement. Aucun envoi réel : transport « log ».
process.env.ALTAIR_MAIL_TRANSPORT = "log";
const NOW = new Date("2026-12-01T12:00:00Z");
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, account: string;
let n = 0;
const message = (o: Partial<typeof schema.mailMessages.$inferInsert> = {}) =>
  db
    .insert(schema.mailMessages)
    .values({
      organizationId: A.ctx.organizationId,
      accountId: account,
      externalId: `ext-${++n}`,
      threadId: `th-${n}`,
      fromName: "Julie Martin",
      fromEmail: "julie@example.com",
      subject: "Demande de privatisation",
      bodyText: "Bonjour, nous serions 25.",
      receivedAt: new Date("2026-11-30T10:00:00Z"),
      category: "reservation",
      ...o,
    })
    .returning()
    .then((r) => r[0]!);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Reponses");
  B = await makeTenant("ReponsesVoisin");
  const co = await createCompany(A.ctx, { legalName: "Réponses SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  account = (
    await db
      .insert(schema.mailAccounts)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        email: "resto@example.com",
        status: "connected",
      })
      .returning()
  )[0]!.id;
});
afterAll(async () => {
  await pool.end();
});

describe("Réponses automatiques (MAIL-REPLY-001 à 003)", () => {
  it("sans modèle : rien ; modèles : droits, brouillon personnalisé, adresses automatiques et conversations déjà traitées ignorées", async () => {
    const first = await message();
    expect(await prepareReplyDrafts(A.ctx.organizationId, db, NOW)).toBe(0);
    await expect(
      createReplyTemplateFromPreset({ ...A.ctx, role: "staff" } as AccessContext, "reservation"),
    ).rejects.toThrow(PermissionDeniedError);
    await createReplyTemplateFromPreset(A.ctx, "reservation");
    await createReplyTemplate(A.ctx, {
      name: "Factures",
      category: "facture",
      subject: "Re: {objet}",
      body: "Bonjour {prenom}, facture bien reçue. {signature}",
    });
    await message({ fromEmail: "no-reply@plateforme.fr", subject: "Nouvelle réservation" });
    await message({ threadId: first.threadId, subject: "Re: Demande de privatisation" }); // même conversation
    await message({ category: "commande", subject: "Livraison" }); // aucun modèle « commande »
    await message({
      category: "facture",
      fromName: "Primeur SARL",
      fromEmail: "compta@primeur.fr",
      subject: "Facture F-12",
    });
    expect(await prepareReplyDrafts(A.ctx.organizationId, db, NOW)).toBe(2);
    expect(await prepareReplyDrafts(A.ctx.organizationId, db, NOW)).toBe(0);
    const drafts = await listReplyDrafts(A.ctx);
    const resa = drafts.find((d) => d.d.toEmail === "julie@example.com")!;
    expect(resa.d.subject).toBe("Re: Demande de privatisation");
    expect(resa.d.body).toContain("Bonjour Julie,");
    expect(resa.d.body).toContain("Le Bistrot");
    expect(drafts.find((d) => d.d.toEmail === "compta@primeur.fr")!.d.body).toContain(
      "Bonjour Madame, Monsieur, facture bien reçue.",
    );
    const notes = await db
      .select()
      .from(schema.notifications)
      .where(
        and(
          eq(schema.notifications.organizationId, A.ctx.organizationId),
          eq(schema.notifications.kind, "reponse_a_valider"),
        ),
      );
    expect(notes.length).toBeGreaterThanOrEqual(1);
    expect(await listReplyDrafts(B.ctx)).toEqual([]);
  });

  it("envoi : jamais sans boîte d'envoi ; relu et corrigé puis envoyé une fois ; écarter ; audit", async () => {
    const [fact, resa] = (await listReplyDrafts(A.ctx)).sort((a, b) => a.d.toEmail.localeCompare(b.d.toEmail));
    await expect(sendReplyDraft(A.ctx, fact!.d.id, { subject: "Re: x", body: "Bonjour" })).rejects.toThrow(
      /Boîte d'envoi non configurée/,
    );
    await db.insert(schema.integrationConnections).values({
      organizationId: A.ctx.organizationId,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "envoi@example.com", senderName: "Le Bistrot", appUrl: "http://localhost:3000" },
    });
    await expect(
      sendReplyDraft({ ...A.ctx, role: "staff" } as AccessContext, fact!.d.id, { subject: "x", body: "yy" }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(sendReplyDraft(B.ctx, fact!.d.id, { subject: "x", body: "yy" })).rejects.toThrow();
    await sendReplyDraft(A.ctx, fact!.d.id, { subject: "Re: Facture F-12", body: "Bonjour, facture reçue, merci." });
    const out = await db
      .select()
      .from(schema.emailOutbox)
      .where(
        and(eq(schema.emailOutbox.organizationId, A.ctx.organizationId), eq(schema.emailOutbox.kind, "reponse_mail")),
      );
    expect(out.map((o) => [o.toEmail, o.subject, o.text])).toEqual([
      ["compta@primeur.fr", "Re: Facture F-12", "Bonjour, facture reçue, merci."],
    ]);
    await expect(sendReplyDraft(A.ctx, fact!.d.id, { subject: "x", body: "yy" })).rejects.toThrow(/déjà/);
    await discardReplyDraft(A.ctx, resa!.d.id);
    expect(await listReplyDrafts(A.ctx)).toEqual([]);
    expect((await listReplyDrafts(A.ctx, "envoye")).map((d) => d.d.subject)).toEqual(["Re: Facture F-12"]);
    const audit = await db
      .select({ a: schema.auditLog.action })
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.entityType, "mail_reply_draft"),
        ),
      );
    expect(audit.map((x) => x.a).sort()).toEqual(["mail.reply_discarded", "mail.reply_sent"]);
  });

  it("démonstration : aucun envoi", async () => {
    await db
      .update(schema.organizations)
      .set({ isDemo: true })
      .where(eq(schema.organizations.id, A.ctx.organizationId));
    await message({ fromEmail: "autre@example.com", subject: "Groupe de 12" });
    expect(await prepareReplyDrafts(A.ctx.organizationId, db, NOW)).toBe(1);
    const [d] = await listReplyDrafts(A.ctx);
    await expect(sendReplyDraft(A.ctx, d!.d.id, { subject: d!.d.subject, body: d!.d.body })).rejects.toThrow(
      /Démonstration/,
    );
  });
});
