import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import {
  MailError,
  disconnectMail,
  enqueueMail,
  getMailSettings,
  saveMailSettings,
  testMail,
} from "@/lib/services/core/mail";
import {
  canResend,
  deliverAllPending,
  deliverOutbox,
  nextAttempt,
  recentMails,
  retryFailedMails,
} from "@/lib/services/core/mail-envoi";
import { nextMailRetryMs } from "@/lib/services/core/notification-envois";
import { absenceRequestMail, planningMail } from "@/lib/mail/messages";
import { PAST_REASON } from "@/lib/services/core/mail-perimes";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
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
  it("serveur injoignable toute une journée : aucun essai compté, tout part à la reprise (C16-186)", async () => {
    const id = await add("panne@boite-injoignable.invalid");
    const next = await add("suivant-panne@test.local");
    // Une passe par heure : avec cinq essais comptés, l'e-mail était perdu avant le soir.
    for (let h = 1; h <= 24; h++)
      expect(await deliverOutbox(A.org.id, db, at(2000 + h * 60))).toEqual({ sent: 0, failed: 1 });
    expect(await row(id)).toMatchObject({ status: "en_attente", attempts: 0 });
    expect((await row(id)).lastError).toMatch(/Impossible de joindre/);
    expect(await row(next)).toMatchObject({ status: "en_attente", attempts: 0, nextAttemptAt: null });
    await db.update(schema.emailOutbox).set({ toEmail: "panne@test.local" }).where(eq(schema.emailOutbox.id, id));
    expect(await deliverOutbox(A.org.id, db, at(2000 + 25 * 60))).toEqual({ sent: 2, failed: 0 });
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

describe("sujet passé pendant que l'e-mail attendait (C16-176 à C16-178)", () => {
  const late = new Date("2027-03-10T17:00:00Z");
  const wait = async (kind: string, to: string, written: string) => {
    const O = schema.emailOutbox;
    const all = async () => (await db.select({ id: O.id }).from(O).where(eq(O.toEmail, to))).map((x) => x.id);
    const before = new Set(await all());
    await enqueueMail(db, A.org.id, { kind, to, subject: `Objet ${kind}`, text: "123456" });
    const id = (await all()).find((x) => !before.has(x))!;
    await db
      .update(schema.emailOutbox)
      .set({ createdAt: new Date(written) })
      .where(eq(schema.emailOutbox.id, id));
    return id;
  };
  const states = async (ids: string[]) => Promise.all(ids.map(async (id) => (await row(id)).status));
  let est: string;
  beforeAll(async () => {
    const co = await createCompany(A.ctx, { legalName: "Retard SAS" });
    est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Retard" })).id;
    await db.delete(schema.emailOutbox);
  });

  it("bon de commande : ni après l'annulation, ni après le jour de livraison ; il part sinon", async () => {
    const [s] = await db
      .insert(schema.suppliers)
      .values({ organizationId: A.org.id, name: "Primeur Retard", createdBy: A.userId })
      .returning();
    const ids: string[] = [];
    // Dernier cas : bon saisi après coup, sa date était déjà passée quand l'e-mail a été écrit.
    for (const [i, [status, expectedDate]] of (
      [
        ["cancelled", "2027-03-12"],
        ["sent", "2027-03-09"],
        ["sent", "2027-03-10"],
        ["sent", "2027-03-01"],
      ] as const
    ).entries()) {
      const id = await wait("commande_fournisseur", `cde${i}@primeur.example`, "2027-03-08T09:00:00Z");
      ids.push(id);
      await db.insert(schema.purchaseOrders).values({
        organizationId: A.org.id,
        establishmentId: est,
        supplierId: s!.id,
        number: `BC-${i}`,
        status,
        expectedDate,
        emailOutboxIds: [id],
        createdBy: A.userId,
      });
    }
    expect(await deliverOutbox(A.org.id, db, late)).toEqual({ sent: 2, failed: 0 });
    expect(await states(ids)).toEqual(["echec", "echec", "envoye", "envoye"]);
    expect((await row(ids[0]!)).lastError).toBe(PAST_REASON.order);
    // Renvoyé à la main : le motif est dit, pas un nouvel essai qui n'aura jamais lieu.
    await db.update(schema.emailOutbox).set({ createdAt: new Date() }).where(eq(schema.emailOutbox.id, ids[0]!));
    await expect(retryFailedMails(A.ctx, ids[0]!)).rejects.toThrow(PAST_REASON.order);
  });

  it("réservation et table proposée : rien après l'heure du client", async () => {
    const book = (email: string, startsAt: string) =>
      db.insert(schema.reservations).values({
        organizationId: A.org.id,
        establishmentId: est,
        day: startsAt.slice(0, 10),
        time: "12:30",
        startsAt: new Date(startsAt),
        endsAt: new Date(new Date(startsAt).getTime() + 7_200_000),
        covers: 2,
        name: "Client Retard",
        email,
        createdBy: A.userId,
      });
    await book("Hier@client.example", "2027-03-09T11:30:00Z");
    await book("demain@client.example", "2027-03-09T11:30:00Z");
    await book("demain@client.example", "2027-03-11T11:30:00Z");
    await book("place@client.example", "2027-03-08T08:30:00Z");
    for (const [email, offeredTime] of [
      ["midi@client.example", "17:30"],
      ["soir@client.example", "20:30"],
    ])
      await db.insert(schema.reservationWaitlist).values({
        organizationId: A.org.id,
        establishmentId: est,
        day: "2027-03-10",
        timeFrom: "12:00",
        timeTo: "21:00",
        covers: 2,
        name: "Attente",
        email,
        status: "proposee",
        offeredTime,
        createdBy: A.userId,
      });
    const old = "2027-03-08T09:00:00Z";
    const ids = [
      await wait("reservation_confirmation", "hier@client.example", old),
      await wait("reservation_annulation", "demain@client.example", old),
      // Table notée après l'arrivée du client : sa confirmation part.
      await wait("reservation_confirmation", "place@client.example", old),
      await wait("reservation_liste_attente", "midi@client.example", old),
      await wait("reservation_liste_attente", "soir@client.example", old),
    ];
    expect(await deliverOutbox(A.org.id, db, late)).toEqual({ sent: 3, failed: 0 });
    expect(await states(ids)).toEqual(["echec", "envoye", "envoye", "echec", "envoye"]);
  });

  it("réservation annulée ou modifiée entre-temps : l'ancienne confirmation ne part pas (C16-285)", async () => {
    const book = async (email: string, manageToken: string, status: "confirmee" | "annulee") => {
      const startsAt = new Date("2027-03-20T11:30:00Z");
      await db.insert(schema.reservations).values({
        organizationId: A.org.id,
        establishmentId: est,
        day: "2027-03-20",
        time: "12:30",
        startsAt,
        endsAt: new Date(startsAt.getTime() + 7_200_000),
        covers: 2,
        name: "Client Attente",
        email,
        status,
        manageToken,
        createdBy: A.userId,
      });
    };
    await book("deux@client.example", "a".repeat(32), "annulee");
    await book("deux@client.example", "b".repeat(32), "confirmee");
    await book("change@client.example", "c".repeat(32), "confirmee");
    const about = async (kind: string, to: string, token: string, written: string) => {
      const id = await wait(kind, to, written);
      await db
        .update(schema.emailOutbox)
        .set({ text: `Pour annuler : https://altair.test/ma-reservation/${token}` })
        .where(eq(schema.emailOutbox.id, id));
      return id;
    };
    const ids = [
      await about("reservation_confirmation", "deux@client.example", "a".repeat(32), "2027-03-10T16:00:00Z"),
      // Sa deuxième réservation tient toujours.
      await about("reservation_confirmation", "deux@client.example", "b".repeat(32), "2027-03-10T16:01:00Z"),
      await wait("reservation_annulation", "deux@client.example", "2027-03-10T16:02:00Z"),
      await about("reservation_confirmation", "change@client.example", "c".repeat(32), "2027-03-10T16:00:00Z"),
      await about("reservation_modification", "change@client.example", "c".repeat(32), "2027-03-10T16:05:00Z"),
    ];
    expect(await deliverOutbox(A.org.id, db, late)).toEqual({ sent: 3, failed: 0 });
    expect(await states(ids)).toEqual(["echec", "envoye", "envoye", "echec", "envoye"]);
    expect((await row(ids[0]!)).lastError).toBe(PAST_REASON.bookingChanged);
  });

  it("planning changé pendant l'attente : une seule version part, la dernière (C16-286)", async () => {
    const plan = async (
      firstName: string,
      changed: boolean,
      written: string,
      monday = "2027-03-15",
      place?: string,
    ) => {
      const id = await wait("planning", "famille@salarie.example", written);
      const mail = planningMail({
        firstName,
        monday,
        sunday: "2027-03-21",
        changed,
        lines: [],
        total: "0 h",
        link: null,
        sender: "Relance",
        place,
      });
      await db.update(schema.emailOutbox).set(mail).where(eq(schema.emailOutbox.id, id));
      return id;
    };
    const ids = [
      await plan("Ana", false, "2027-03-10T16:00:00Z"),
      await plan("Ana", true, "2027-03-10T16:10:00Z"),
      await plan("Ana", true, "2027-03-10T16:20:00Z"),
      // Autre personne à la même adresse, autre semaine, autre restaurant : rien à voir.
      await plan("Bob", false, "2027-03-10T16:00:00Z"),
      await plan("Ana", false, "2027-03-10T16:00:00Z", "2027-03-22"),
      await plan("Ana", false, "2027-03-10T16:00:00Z", "2027-03-15", "Le Port"),
    ];
    expect(await deliverOutbox(A.org.id, db, late)).toEqual({ sent: 4, failed: 0 });
    expect(await states(ids)).toEqual(["echec", "echec", "envoye", "envoye", "envoye", "envoye"]);
    expect((await row(ids[0]!)).lastError).toBe(PAST_REASON.planning);
  });

  it("planning d'une semaine finie : plus envoyé ; celui de la semaine en cours part (C16-292)", async () => {
    const plan = async (to: string, monday: string, sunday: string, written: string) => {
      const id = await wait("planning", to, written);
      const mail = planningMail({
        firstName: "Zoé",
        monday,
        sunday,
        changed: false,
        lines: [{ date: sunday, text: "11:00 – 15:00" }],
        total: "4 h",
        link: null,
        sender: "Relance",
      });
      await db.update(schema.emailOutbox).set(mail).where(eq(schema.emailOutbox.id, id));
      return id;
    };
    const ids = [
      await plan("finie@salarie.example", "2027-03-01", "2027-03-07", "2027-03-05T16:00:00Z"),
      await plan("encours@salarie.example", "2027-03-08", "2027-03-14", "2027-03-05T16:00:00Z"),
      // Semaine publiée après coup, pour corriger les heures : l'e-mail est voulu.
      await plan("apres@salarie.example", "2027-03-01", "2027-03-07", "2027-03-08T09:00:00Z"),
    ];
    expect(await deliverOutbox(A.org.id, db, late)).toEqual({ sent: 2, failed: 0 });
    expect(await states(ids)).toEqual(["echec", "envoye", "envoye"]);
    expect((await row(ids[0]!)).lastError).toBe(PAST_REASON.planningPast);
  });

  it("demande d'avoir réglée entre-temps : le fournisseur n'est pas relancé (C16-287)", async () => {
    const supplier = await createSupplier(A.ctx, { name: "Marée Durand", email: "avoir@maree.example" });
    const ids: string[] = [];
    const states5 = ["accepted", "refused", "cancelled", "sent", "partial"];
    for (const [i, status] of states5.entries()) {
      const number = `DA-2027-000${i + 1}`;
      await db.insert(schema.creditRequests).values({
        organizationId: A.org.id,
        establishmentId: est,
        supplierId: supplier.id,
        number,
        status,
        requestDate: "2027-03-01",
        totalHt: "10.00",
        createdBy: A.userId,
      });
      const id = await wait("demande_avoir", "avoir@maree.example", "2027-03-10T16:00:00Z");
      await db
        .update(schema.emailOutbox)
        .set({ subject: `${i % 2 ? "" : "Relance : "}Demande d'avoir ${number} — Relance — commande BC-2027-0009` })
        .where(eq(schema.emailOutbox.id, id));
      ids.push(id);
    }
    expect(await deliverOutbox(A.org.id, db, late)).toEqual({ sent: 2, failed: 0 });
    expect(await states(ids)).toEqual(["echec", "echec", "echec", "envoye", "envoye"]);
    expect((await row(ids[0]!)).lastError).toBe(PAST_REASON.credit);
  });

  it("demande d'absence retirée ou déjà traitée : le restaurant ne la reçoit plus (C16-289)", async () => {
    let count = 0;
    const ask = async (firstName: string, statuses: string[]) => {
      const [e] = await db
        .insert(schema.employees)
        .values({
          organizationId: A.org.id,
          establishmentId: est,
          team: "salle",
          registryNumber: 900 + ++count,
          firstName,
          birthName: "D'Avis",
          lastName: "D'Avis",
        })
        .returning();
      for (const status of statuses)
        await db.insert(schema.absenceRequests).values({
          organizationId: A.org.id,
          employeeId: e!.id,
          kind: "conge_paye",
          startDate: "2027-04-01",
          endDate: "2027-04-02",
          status,
          createdBy: A.userId,
        });
      const id = await wait("absence_demande", "direction@resto.example", "2027-03-10T16:00:00Z");
      const { subject } = absenceRequestMail({
        employee: `${firstName} D'Avis`,
        what: "du 01/04 au 02/04",
        comment: null,
        link: "https://altair.test/planning/absences",
        sender: "Relance",
      });
      await db.update(schema.emailOutbox).set({ subject }).where(eq(schema.emailOutbox.id, id));
      return id;
    };
    const ids = [
      await ask("Ines", ["annulee"]),
      await ask("Omar", ["acceptee"]),
      await ask("Lina", ["annulee", "en_attente"]),
    ];
    expect(await deliverOutbox(A.org.id, db, late)).toEqual({ sent: 1, failed: 0 });
    expect(await states(ids)).toEqual(["echec", "echec", "envoye"]);
    expect((await row(ids[0]!)).lastError).toBe(PAST_REASON.absence);
  });

  it("code de signature : plus après 15 minutes, et il ne reste pas en base", async () => {
    const [old, fresh] = [
      await wait("signature_code", "vieux@salarie.example", "2027-03-10T16:44:00Z"),
      await wait("signature_code", "neuf@salarie.example", "2027-03-10T16:50:00Z"),
    ];
    expect(await deliverOutbox(A.org.id, db, late)).toEqual({ sent: 1, failed: 0 });
    expect(await states([old, fresh])).toEqual(["echec", "envoye"]);
    expect((await row(old)).text).not.toContain("123456");
  });
});
