import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import {
  MailError,
  canResend,
  deliverAllPending,
  deliverOutbox,
  disconnectMail,
  enqueueMail,
  getMailSettings,
  nextAttempt,
  recentMails,
  retryFailedMails,
  saveMailSettings,
  testMail,
} from "@/lib/services/core/mail";
import { nextMailRetryMs } from "@/lib/services/core/notification-center";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { connectMailbox } from "@/lib/services/account/connect";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement ; ALTAIR_MAIL_TRANSPORT=log : aucun envoi réseau. Une adresse en « @refus-temporaire.invalid » simule un refus temporaire.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
const T0 = new Date();
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const row = async (id: string) => (await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.id, id)))[0]!;
const lastOf = async (to: string) =>
  (
    await db
      .select()
      .from(schema.emailOutbox)
      .where(and(eq(schema.emailOutbox.organizationId, A.org.id), eq(schema.emailOutbox.toEmail, to)))
  ).at(-1)!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Relance");
  B = await makeTenant("Voisin");
  await saveMailSettings(
    A.ctx,
    { address: "resto@gmail.com", senderName: "Relance", appPassword: "abcdabcdabcdabcd" },
    "https://altair.test",
  );
  await deliverOutbox(A.org.id);
});
afterAll(async () => {
  await pool.end();
});

describe("renvoi des e-mails en échec", () => {
  it("attente croissante entre deux essais : 5 min, 15 min, 1 h, 4 h", () => {
    expect([1, 2, 3, 4].map((n) => (nextAttempt(n, T0).getTime() - T0.getTime()) / 60_000)).toEqual([5, 15, 60, 240]);
  });

  it("un refus temporaire est retenté plus tard, pas à chaque passage", async () => {
    await enqueueMail(db, A.org.id, {
      kind: "planning",
      to: "lea@refus-temporaire.invalid",
      subject: "Planning",
      text: "t",
    });
    const id = (await lastOf("lea@refus-temporaire.invalid")).id;
    expect(await deliverOutbox(A.org.id, db, at(0))).toEqual({ sent: 0, failed: 1 });
    expect(await row(id)).toMatchObject({ status: "en_attente", attempts: 1 });
    expect((await row(id)).nextAttemptAt!.getTime()).toBe(at(5).getTime());
    // Passage suivant du planificateur trop tôt : rien n'est tenté.
    expect(await deliverAllPending(db, at(2))).toEqual({ sent: 0, failed: 0 });
    expect(await deliverAllPending(db, at(6))).toEqual({ sent: 0, failed: 1 });
    expect(await row(id)).toMatchObject({ attempts: 2 });
    // L'adresse est corrigée : l'essai suivant part.
    await db.update(schema.emailOutbox).set({ toEmail: "lea@test.local" }).where(eq(schema.emailOutbox.id, id));
    expect(await deliverAllPending(db, at(22))).toEqual({ sent: 1, failed: 0 });
    expect(await row(id)).toMatchObject({ status: "envoye", attempts: 3, nextAttemptAt: null, lastError: null });
  });

  it("après 5 essais : en échec ; renvoi à la main par le propriétaire seulement", async () => {
    await enqueueMail(db, A.org.id, {
      kind: "absence_reponse",
      to: "tom@refus-temporaire.invalid",
      subject: "Réponse",
      text: "t",
    });
    const id = (await lastOf("tom@refus-temporaire.invalid")).id;
    for (const m of [0, 5, 20, 80, 320]) await deliverOutbox(A.org.id, db, at(m));
    const failed = await row(id);
    expect(failed).toMatchObject({ status: "echec", attempts: 5, nextAttemptAt: null });
    expect(canResend(failed)).toBe(true);
    await expect(retryFailedMails({ ...A.ctx, role: "manager" }, id)).rejects.toThrow(PermissionDeniedError);
    await expect(retryFailedMails(B.ctx, id)).rejects.toThrow(MailError);
    await db.update(schema.emailOutbox).set({ toEmail: "tom@test.local" }).where(eq(schema.emailOutbox.id, id));
    expect(await retryFailedMails(A.ctx, id)).toMatchObject({ requeued: 1, sent: 1, failed: 0 });
    expect(await row(id)).toMatchObject({ status: "envoye", attempts: 1 });
    await expect(retryFailedMails(A.ctx, id)).rejects.toThrow(/ne peut plus/);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "mail.retry")));
    expect(audit).toHaveLength(1);
  });

  it("une alerte passe devant la newsletter ; son nouvel essai a une heure (C16-139, C16-140)", async () => {
    const E = schema.emailOutbox;
    const mails = Array.from({ length: 60 }, (_, i) => ({
      organizationId: B.org.id,
      kind: "campagne",
      toEmail: `client${i}@test.local`,
      subject: "Newsletter",
      text: "t",
      createdAt: at(-30),
    }));
    await saveMailSettings(
      B.ctx,
      { address: "voisin@gmail.com", senderName: "Voisin", appPassword: "abcdabcdabcdabcd" },
      "https://altair.test",
    );
    await db.insert(E).values(mails);
    for (const to of ["chef@test.local", "adjoint@refus-temporaire.invalid"])
      await enqueueMail(db, B.org.id, { kind: "notification", to, subject: "Chambre froide", text: "t" });
    expect(await nextMailRetryMs(B.org.id)).toBeNull();
    expect(await deliverOutbox(B.org.id)).toEqual({ sent: 49, failed: 1 });
    const [chef] = await db
      .select()
      .from(E)
      .where(and(eq(E.organizationId, B.org.id), eq(E.toEmail, "chef@test.local")));
    expect(chef!.status).toBe("envoye");
    const wait = (await nextMailRetryMs(B.org.id))!;
    expect(wait).toBeGreaterThan(4 * 60_000);
    expect(wait).toBeLessThan(6 * 60_000);
    // Le reste de la newsletter part au paquet suivant ; rien n'est gardé pour les tests d'après.
    expect(await deliverOutbox(B.org.id)).toEqual({ sent: 12, failed: 0 });
    await disconnectMail(B.ctx);
  });

  it("code de signature refusé par Gmail : effacé de la base, jamais montré au directeur", async () => {
    await enqueueMail(db, A.org.id, {
      kind: "signature_code",
      to: "noe@refus-definitif.invalid",
      subject: "Votre code de signature : 654321",
      text: "Votre code : 654321",
    });
    const id = (await lastOf("noe@refus-definitif.invalid")).id;
    const seen = async () => JSON.stringify(await recentMails(A.ctx));
    expect(await seen()).not.toContain("654321");
    await deliverOutbox(A.org.id);
    const r = await row(id);
    expect(r.status).toBe("echec");
    expect(`${r.subject} ${r.text}`).not.toContain("654321");
    expect(await seen()).not.toContain("654321");
  });

  it("une alerte passe devant la newsletter ; son nouvel essai a une heure (C16-139, C16-140)", async () => {
    const E = schema.emailOutbox;
    const mails = Array.from({ length: 60 }, (_, i) => ({
      organizationId: B.org.id,
      kind: "campagne",
      toEmail: `client${i}@test.local`,
      subject: "Newsletter",
      text: "t",
      createdAt: at(-30),
    }));
    await saveMailSettings(
      B.ctx,
      { address: "voisin@gmail.com", senderName: "Voisin", appPassword: "abcdabcdabcdabcd" },
      "https://altair.test",
    );
    await db.insert(E).values(mails);
    for (const to of ["chef@test.local", "adjoint@refus-temporaire.invalid"])
      await enqueueMail(db, B.org.id, { kind: "notification", to, subject: "Chambre froide", text: "t" });
    expect(await nextMailRetryMs(B.org.id)).toBeNull();
    expect(await deliverOutbox(B.org.id)).toEqual({ sent: 49, failed: 1 });
    const [chef] = await db
      .select()
      .from(E)
      .where(and(eq(E.organizationId, B.org.id), eq(E.toEmail, "chef@test.local")));
    expect(chef!.status).toBe("envoye");
    const wait = (await nextMailRetryMs(B.org.id))!;
    expect(wait).toBeGreaterThan(4 * 60_000);
    expect(wait).toBeLessThan(6 * 60_000);
    // Le reste de la newsletter part au paquet suivant ; rien n'est gardé pour les tests d'après.
    expect(await deliverOutbox(B.org.id)).toEqual({ sent: 12, failed: 0 });
    await disconnectMail(B.ctx);
  });

  it("codes de signature et e-mails de plus de 7 jours ne sont pas renvoyés ; boîte coupée : refusé", async () => {
    const [code] = await db
      .insert(schema.emailOutbox)
      .values({
        organizationId: A.org.id,
        kind: "signature_code",
        toEmail: "x@test.local",
        subject: "Code 123456",
        text: "t",
        status: "echec",
        attempts: 5,
      })
      .returning();
    const [old] = await db
      .insert(schema.emailOutbox)
      .values({
        organizationId: A.org.id,
        kind: "planning",
        toEmail: "y@test.local",
        subject: "Vieux",
        text: "t",
        status: "echec",
        attempts: 5,
        createdAt: at(-8 * 1440),
      })
      .returning();
    expect(canResend(code!)).toBe(false);
    // Le directeur ne lit jamais le code du salarié : il pourrait signer à sa place (audit 360°, C02-161).
    const seen = (await recentMails(A.ctx)).find((m) => m.id === code!.id)!;
    expect(seen.subject).toBe("Votre code de signature");
    expect(canResend(old!)).toBe(false);
    await expect(retryFailedMails(A.ctx, null)).rejects.toThrow(/Aucun e-mail/);
    const [ok] = await db
      .insert(schema.emailOutbox)
      .values({
        organizationId: A.org.id,
        kind: "planning",
        toEmail: "z@test.local",
        subject: "Récent",
        text: "t",
        status: "echec",
        attempts: 5,
      })
      .returning();
    await disconnectMail(A.ctx);
    await expect(retryFailedMails(A.ctx, null)).rejects.toThrow(/pas connectée/);
    await saveMailSettings(
      A.ctx,
      { address: "resto@gmail.com", senderName: "Relance", appPassword: "abcdabcdabcdabcd" },
      "https://altair.test",
    );
    expect(await retryFailedMails(A.ctx, null)).toMatchObject({ requeued: 1, sent: 1 });
    expect((await row(ok!.id)).status).toBe("envoye");
    expect((await row(code!.id)).status).toBe("echec");
  });

  it("C07-041 : une faute de frappe ou une panne ne coupe pas une boîte qui marche", async () => {
    const save = (address: string, appPassword: string, senderName = "Relance") =>
      saveMailSettings(A.ctx, { address, senderName, appPassword }, "https://altair.test");
    const etat = () => getMailSettings(A.ctx);
    await expect(save("faux@refus-identification.invalid", "abcdabcdabcdabcd")).rejects.toThrow(
      /Rien n'a changé, resto@gmail\.com reste reliée/,
    );
    await expect(save("autre@gmail.com", "")).rejects.toThrow(/Nouvelle adresse/);
    expect(await etat()).toMatchObject({ address: "resto@gmail.com", status: "connected" });
    expect(await save("resto@gmail.com", "", "Nouveau nom")).toMatchObject({ ok: true });
    expect(await etat()).toMatchObject({ senderName: "Nouveau nom", status: "connected" });
    // Gmail injoignable pendant un test : la boîte reste reliée.
    const C = schema.integrationConnections;
    const mine = and(eq(C.organizationId, A.org.id), eq(C.provider, "gmail"));
    const config = (address: string) => ({ address, senderName: "Relance", appUrl: "https://altair.test" });
    await db
      .update(C)
      .set({ publicConfig: config("panne@injoignable.invalid") })
      .where(mine);
    expect((await testMail(A.ctx)).ok).toBe(false);
    expect((await etat()).status).toBe("connected");
    // Mot de passe révoqué chez Google : là, elle passe en erreur.
    await db
      .update(C)
      .set({ publicConfig: config("faux@refus-identification.invalid") })
      .where(mine);
    expect((await testMail(A.ctx)).ok).toBe(false);
    expect((await etat()).status).toBe("error");
    await save("resto@gmail.com", "abcdabcdabcdabcd");
  });

  it("C07-042 : délier la boîte n'annule pas les e-mails confiés à la boîte ALTAIR", async () => {
    const mail = { organizationId: A.org.id, kind: "planning", subject: "En file", text: "t" };
    const [own, relay] = await db
      .insert(schema.emailOutbox)
      .values([
        { ...mail, toEmail: "own@test.local" },
        { ...mail, toEmail: "relais@test.local", via: "plateforme" },
      ])
      .returning();
    await disconnectMail(A.ctx);
    expect((await row(own!.id)).status).toBe("echec");
    expect((await row(relay!.id)).status).toBe("en_attente");
    await db.update(schema.emailOutbox).set({ status: "echec" }).where(eq(schema.emailOutbox.id, relay!.id));
    await saveMailSettings(
      A.ctx,
      { address: "resto@gmail.com", senderName: "Relance", appPassword: "abcdabcdabcdabcd" },
      "https://altair.test",
    );
  });

  it("envois simultanés : un e-mail en cours d'envoi n'est pas repris par une autre passe", async () => {
    await enqueueMail(db, A.org.id, { kind: "planning", to: "verrou@test.local", subject: "Planning", text: "t" });
    const id = (await lastOf("verrou@test.local")).id;
    // Une autre passe tient l'e-mail (verrou de ligne) : celle-ci le laisse.
    let locked!: () => void, release!: () => void;
    const isLocked = new Promise<void>((r) => {
      locked = r;
    });
    const held = db.transaction(async (tx) => {
      await tx.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.id, id)).for("update");
      locked();
      await new Promise<void>((r) => {
        release = r;
      });
    });
    await isLocked;
    expect(await deliverOutbox(A.org.id, db, at(0))).toEqual({ sent: 0, failed: 0 });
    release();
    await held;
    expect(await row(id)).toMatchObject({ status: "en_attente", attempts: 0 });

    // Un e-mail réservé par une passe (prochain essai repoussé) n'est pas repris par la suivante tant que la réservation court.
    await db
      .update(schema.emailOutbox)
      .set({ nextAttemptAt: at(60) })
      .where(eq(schema.emailOutbox.id, id));
    expect(await deliverAllPending(db, at(1))).toEqual({ sent: 0, failed: 0 });
    // Réservation expirée (serveur arrêté en plein envoi) : l'e-mail repart.
    expect(await deliverOutbox(A.org.id, db, at(61))).toEqual({ sent: 1, failed: 0 });

    // Plusieurs passes lancées en même temps : chaque e-mail part une seule fois.
    for (let i = 0; i < 12; i++)
      await enqueueMail(db, A.org.id, { kind: "campagne", to: `client${i}@test.local`, subject: "Offre", text: "t" });
    const runs = await Promise.all([1, 2, 3, 4].map(() => deliverOutbox(A.org.id, db, at(62))));
    expect(runs.reduce((n, r) => n + r.sent, 0)).toBe(12);
    const rows = await db
      .select()
      .from(schema.emailOutbox)
      .where(and(eq(schema.emailOutbox.organizationId, A.org.id), eq(schema.emailOutbox.kind, "campagne")));
    expect(rows.every((r) => r.status === "envoye" && r.attempts === 1)).toBe(true);
  });
});

describe("refus de Gmail et e-mails trop anciens (audit du 23/12/2026)", () => {
  const add = async (to: string, kind = "planning") => {
    await enqueueMail(db, A.org.id, { kind, to, subject: "Planning", text: "t" });
    return (await lastOf(to)).id;
  };
  it("adresse refusée : en échec tout de suite, sans quatre essais inutiles", async () => {
    const id = await add("x@refus-definitif.invalid");
    await deliverOutbox(A.org.id, db, at(1000));
    expect(await row(id)).toMatchObject({
      status: "echec",
      attempts: 1,
      lastError: "Adresse du destinataire refusée par Gmail.",
    });
  });
  it("limite du jour : l'essai n'est pas compté et les suivants attendent", async () => {
    const id = await add("y@limite-du-jour.invalid");
    const next = await add("suivant-quota@test.local");
    await deliverOutbox(A.org.id, db, at(1000));
    expect(await row(id)).toMatchObject({ status: "en_attente", attempts: 0 });
    expect((await row(id)).lastError).toMatch(/Limite d'envoi du jour/);
    expect((await row(id)).nextAttemptAt!.getTime()).toBe(at(1240).getTime());
    expect(await row(next)).toMatchObject({ status: "en_attente", attempts: 0, nextAttemptAt: null });
    await db.update(schema.emailOutbox).set({ toEmail: "y@test.local" }).where(eq(schema.emailOutbox.id, id));
    expect(await deliverAllPending(db, at(1241))).toEqual({ sent: 2, failed: 0 });
  });
  it("resté plus de 7 jours en file : jamais envoyé en retard", async () => {
    const id = await add("vieux@test.local");
    const old = new Date(T0.getTime() - 8 * 86_400_000);
    await db.update(schema.emailOutbox).set({ createdAt: old }).where(eq(schema.emailOutbox.id, id));
    expect(await deliverOutbox(A.org.id, db, T0)).toEqual({ sent: 0, failed: 0 });
    expect(await deliverAllPending(db, T0)).toEqual({ sent: 0, failed: 0 });
    expect(await row(id)).toMatchObject({ status: "echec" });
    expect((await row(id)).lastError).toMatch(/trop ancien/);
  });
  it("lien de carte de fidélité effacé après envoi : jamais renvoyé à la main", () => {
    expect(canResend({ status: "echec", kind: "carte_fidelite_lien", createdAt: new Date(), sentAt: null })).toBe(
      false,
    );
  });
});

describe("C13-079 : la boîte d'envoi change", () => {
  it("le propriétaire l'apprend à chaque nouvelle adresse, pas quand seul le nom change", async () => {
    const avis = async () =>
      (
        await db
          .select()
          .from(schema.notifications)
          .where(and(eq(schema.notifications.userId, B.userId), eq(schema.notifications.kind, "boite_envoi_changee")))
      ).map((n) => n.body);
    const save = (address: string, senderName: string, appPassword = "abcdabcdabcdabcd") =>
      connectMailbox(B.ctx, { address, senderName, appPassword }, "https://altair.test");
    expect(await save("premiere@gmail.com", "Voisin")).toMatchObject({ ok: true });
    expect(await avis()).toHaveLength(1);
    await save("premiere@gmail.com", "Voisin et fils", "");
    expect(await avis()).toHaveLength(1);
    await save("seconde@gmail.com", "Voisin");
    expect((await avis()).filter((b) => b!.includes("seconde@gmail.com"))).toHaveLength(1);
    // Accès refusés : rien n'a changé, rien ne s'annonce.
    await expect(save("faux@refus-identification.invalid", "Voisin")).rejects.toThrow(MailError);
    expect(await avis()).toHaveLength(2);
  });
});
