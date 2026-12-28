import { afterAll, beforeAll, expect, it } from "vitest";
import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { inviteMember } from "@/lib/services/account/members-invitations";
import { disconnectMail, enqueueMail, saveMailSettings } from "@/lib/services/core/mail";
import { deliverAllPending, deliverOutbox } from "@/lib/services/core/mail-envoi";
import { tellAbandonedMails, tellUndelivered } from "@/lib/services/core/mail-retours";
import { setPreference } from "@/lib/services/core/notification-preferences";
import { createCreditRequest } from "@/lib/services/finance/credit-requests";
import { emailCreditRequest, remindCreditRequest } from "@/lib/services/finance/credit-auto";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { homeTodo } from "@/lib/services/steering/home-todo";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { updateEmployer } from "@/lib/services/team/hr-documents";
import { cancelSignature, requestSignature, resendSignature } from "@/lib/services/team/signatures";
import { runExpiredSignatures } from "@/lib/services/team/signatures-rappels";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

// E-mail refusé tout de suite par Gmail (C16-143). Données fictives ; ALTAIR_MAIL_TRANSPORT=log : aucun envoi réseau.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, emp: string, contractId: string;
const N = schema.notifications;
const bell = (kind: string) =>
  db
    .select()
    .from(N)
    .where(and(eq(N.kind, kind), eq(N.userId, A.userId)))
    .orderBy(desc(N.createdAt));
const unread = async (kind: string) => (await bell(kind)).filter((n) => !n.readAt).length;
const address = (email: string) => db.update(schema.employees).set({ email }).where(eq(schema.employees.id, emp));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Refus", "owner", ["haccp", "rh", "achats", "marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Refus SAS", legalForm: "SAS", siren: "123456782" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Refus Paris" })).id;
  await updateEmployer(A.ctx, est, {
    representativeName: "Alex Exemple",
    representativeTitle: "Gérant",
    siret: "123 456 789 00007",
    addressLine: "1 rue Exemple",
    postalCode: "75000",
    city: "Paris",
  });
  await saveMailSettings(
    A.ctx,
    { address: "resto@gmail.com", senderName: "Refus", appPassword: "abcdabcdabcdabcd" },
    "https://altair.test",
  );
  emp = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Léa",
      birthName: "Fictive",
      lastName: "Fictive",
      email: "lea@test.local",
      birthDate: "1995-03-01",
      addressLine: "2 rue Fictive",
      postalCode: "75000",
      city: "Paris",
      contract: {
        kind: "cdi",
        startDate: "2026-01-05",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "12,5",
      },
    })
  ).id;
  const [c] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, emp));
  contractId = c!.id;
});
afterAll(async () => {
  await pool.end();
});

it("document à signer : celui qui l'a envoyé est prévenu, jusqu'à un renvoi qui part", async () => {
  await address("lea@refus-definitif.invalid");
  const { id } = await requestSignature(A.ctx, emp, "contrat", contractId);
  await deliverOutbox(A.org.id);
  const [alert] = await bell("signature_non_remise");
  expect(alert).toMatchObject({
    userId: A.userId,
    title: "Document à signer non remis à Léa Fictive",
    href: expect.stringContaining(`/equipe/${emp}?onglet=documents`),
  });
  // Ni l'adresse ni le document : tous les responsables n'ont pas le droit de les voir.
  expect(alert!.body).not.toMatch(/@|contrat/i);
  await settleSolvedAlerts();
  expect(await unread("signature_non_remise")).toBe(1);

  await address("lea@test.local");
  await resendSignature(A.ctx, id);
  await deliverOutbox(A.org.id);
  await settleSolvedAlerts();
  expect(await unread("signature_non_remise")).toBe(0);
  expect(await bell("signature_non_remise")).toHaveLength(1);

  // Une relance refusée ne répète pas l'alerte ; un document annulé n'en crée plus.
  const mail = { id: crypto.randomUUID(), org: A.org.id, to: "lea@test.local", request: id };
  await db.transaction((tx) => tellUndelivered(tx, { ...mail, kind: "signature_relance" }, "Refusé."));
  await cancelSignature(A.ctx, id);
  await db.transaction((tx) => tellUndelivered(tx, { ...mail, kind: "signature_demande" }, "Refusé."));
  expect(await bell("signature_non_remise")).toHaveLength(1);
});

it("invitation refusée à l'envoi : prévenu tout de suite, réglé si l'e-mail finit par partir", async () => {
  await inviteMember(A.ctx, { email: "noe@test.local", name: "Noé", role: "manager", allEstablishments: true });
  const O = schema.emailOutbox;
  const mine = and(eq(O.organizationId, A.org.id), eq(O.kind, "invitation"));
  await db
    .update(schema.users)
    .set({ email: "noe@refus-definitif.invalid" })
    .where(eq(schema.users.email, "noe@test.local"));
  await db.update(O).set({ toEmail: "noe@refus-definitif.invalid", status: "en_attente", sentAt: null }).where(mine);
  await deliverOutbox(A.org.id);
  expect(await bell("invitation_non_remise")).toMatchObject([
    { userId: A.userId, title: "Invitation non remise à Noé", readAt: null },
  ]);
  await settleSolvedAlerts();
  expect(await unread("invitation_non_remise")).toBe(1);
  await db.update(O).set({ status: "envoye", sentAt: new Date() }).where(mine);
  await settleSolvedAlerts();
  expect(await unread("invitation_non_remise")).toBe(0);
});

it("demande d'avoir : l'acheteur est prévenu si aucune boîte du fournisseur ne l'a reçue (C16-145)", async () => {
  const sup = (await createSupplier(A.ctx, { name: "Primeur Fictif" })).id;
  const boxes = (orderEmail: string) =>
    db.update(schema.suppliers).set({ email: null, orderEmail }).where(eq(schema.suppliers.id, sup));
  const ask = async () => {
    const { id } = await createCreditRequest(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      requestDate: "2026-12-22",
      lines: [{ label: "Tomates", unit: "kg", reason: "abime", quantity: "2", unitPriceHt: "3,20" }],
    });
    expect(await emailCreditRequest(A.ctx, id, "Refus")).toMatchObject({ emailed: true });
    await deliverOutbox(A.org.id);
    return id;
  };
  // Une des deux boîtes l'a reçue : rien à dire.
  await boxes("un@refus-definitif.invalid, deux@test.local");
  await ask();
  expect(await bell("avoir_non_remis")).toHaveLength(0);

  await boxes("un@refus-definitif.invalid, trois@refus-definitif.invalid");
  const id = await ask();
  const [alert, ...rest] = await bell("avoir_non_remis");
  expect(rest).toHaveLength(0);
  expect(alert).toMatchObject({
    userId: A.userId,
    title: expect.stringMatching(/^Demande d'avoir DA-.* Primeur Fictif$/),
  });
  expect(alert!.href).toContain(`/achats/avoirs/${id}`);
  await settleSolvedAlerts();
  expect(await unread("avoir_non_remis")).toBe(1);

  await boxes("deux@test.local");
  await remindCreditRequest(A.ctx, id, "Refus");
  await deliverOutbox(A.org.id);
  await settleSolvedAlerts();
  expect(await unread("avoir_non_remis")).toBe(0);
  expect(await bell("avoir_non_remis")).toHaveLength(1);
});

it("planning d'un salarié sans accès : le responsable est prévenu, une seule alerte non lue (C16-146)", async () => {
  await address("lea@refus-definitif.invalid");
  const send = async () => {
    const to = (await db.select().from(schema.employees).where(eq(schema.employees.id, emp)))[0]!.email!;
    await enqueueMail(db, A.org.id, { kind: "planning", to, subject: "Planning", text: "Vos horaires" });
    await deliverOutbox(A.org.id);
    await settleSolvedAlerts();
  };
  await send();
  const [alert] = await bell("planning_non_remis");
  expect(alert).toMatchObject({ userId: A.userId, title: "Planning non remis à Léa Fictive", readAt: null });
  expect(alert!.href).toContain(`/equipe/${emp}`);
  expect(alert!.body).not.toContain("@");
  // Semaine suivante, adresse toujours fausse : la nouvelle alerte remplace l'ancienne.
  await db
    .update(N)
    .set({ createdAt: new Date(Date.now() - 3_600_000) })
    .where(eq(N.id, alert!.id));
  await db
    .update(schema.notificationDeliveries)
    .set({ createdAt: new Date(Date.now() - 3_600_000) })
    .where(eq(schema.notificationDeliveries.notificationId, alert!.id));
  await send();
  expect(await bell("planning_non_remis")).toHaveLength(2);
  expect(await unread("planning_non_remis")).toBe(1);
  // C08-259 : même lue, l'alerte reste une tâche de l'accueil tant que l'adresse n'est pas corrigée.
  await db.update(N).set({ readAt: new Date() }).where(eq(N.kind, "planning_non_remis"));
  const home = async () =>
    (await homeTodo(A.ctx, ["rh"])).tasks.filter((t) => t.title.startsWith("Planning non remis"));
  expect(await home()).toMatchObject([{ title: "Planning non remis à Léa Fictive", level: "urgent", module: "rh" }]);
  expect((await homeTodo(A.ctx, ["haccp"])).tasks.filter((t) => t.title.startsWith("Planning non remis"))).toEqual([]);
  await address("lea@test.local");
  await send();
  expect(await unread("planning_non_remis")).toBe(0);
  expect(await home()).toEqual([]);
});

it("réservation : le restaurant sait que le client n'a rien reçu (C16-147)", async () => {
  const soon = new Date(Date.now() + 2 * 86_400_000);
  const day = soon.toISOString().slice(0, 10);
  const [svc] = await db
    .insert(schema.reservationServices)
    .values({
      organizationId: A.org.id,
      establishmentId: est,
      name: "Soir",
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      firstTime: "19:00",
      lastTime: "22:00",
    })
    .returning();
  const row = {
    organizationId: A.org.id,
    establishmentId: est,
    serviceId: svc!.id,
    day,
    time: "20:00",
    startsAt: soon,
    endsAt: new Date(soon.getTime() + 7_200_000),
    covers: 4,
    name: "Dupont Fictif",
    email: "Client@Refus-Definitif.invalid",
    phone: "+33600000000",
    createdBy: A.userId,
  };
  await db.insert(schema.reservations).values(row);
  const to = "client@refus-definitif.invalid";
  const tell = (kind: string) =>
    db.transaction((tx) =>
      tellUndelivered(tx, { id: crypto.randomUUID(), org: A.org.id, kind, to, request: null }, "Refusé."),
    );
  // Aucune table proposée à cette adresse : rien.
  await tell("reservation_liste_attente");
  expect(await bell("reservation_non_remise")).toHaveLength(0);
  await tell("reservation_confirmation");
  const [alert] = await bell("reservation_non_remise");
  expect(alert).toMatchObject({
    title: expect.stringContaining("Réservation sans e-mail reçu : Dupont Fictif, 4 pers."),
    body: expect.stringContaining("Appelez le client"),
  });
  expect(alert!.href).toContain(day);
  await settleSolvedAlerts();
  expect(await unread("reservation_non_remise")).toBe(1);
  await db
    .update(N)
    .set({ href: alert!.href!.replaceAll(day, "2026-01-01") })
    .where(eq(N.id, alert!.id));
  await settleSolvedAlerts();
  expect(await unread("reservation_non_remise")).toBe(0);
});

it("table proposée en liste d'attente, e-mail refusé : le restaurant appelle (C16-148)", async () => {
  const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  await db.insert(schema.reservationWaitlist).values({
    organizationId: A.org.id,
    establishmentId: est,
    day,
    timeFrom: "19:00",
    timeTo: "21:00",
    covers: 2,
    name: "Martin Fictif",
    email: "martin@refus-definitif.invalid",
    status: "proposee",
    offeredAt: new Date(),
    offeredTime: "20:30",
    createdBy: A.userId,
  });
  const to = "martin@refus-definitif.invalid";
  await enqueueMail(db, A.org.id, { kind: "reservation_liste_attente", to, subject: "Une table", text: "Une table" });
  await deliverOutbox(A.org.id);
  const [alert] = await bell("reservation_non_remise");
  expect(alert!.title).toContain("Réservation proposée, e-mail non reçu : Martin Fictif, 2 pers.");
  expect(alert!.body).toContain("à 20 h 30");
  expect(alert!.body).toContain("Aucun téléphone n'est noté");
});

it("demande de groupe : accusé de réception refusé, l'équipe appelle avant le devis, réglé une fois rappelée", async () => {
  const to = "groupe@refus-definitif.invalid";
  const [lead] = await db
    .insert(schema.leads)
    .values({
      organizationId: A.org.id,
      establishmentId: est,
      title: "Séminaire : 30 pers.",
      eventKind: "seminaire",
      contactName: "Client Fictif",
      guests: 30,
      email: to,
      phone: "+33600000000",
      source: "site",
      createdBy: A.userId,
    })
    .returning();
  await enqueueMail(db, A.org.id, { kind: "groupe_demande", to, subject: "Demande reçue", text: "Demande reçue" });
  await deliverOutbox(A.org.id);
  const [alert] = await bell("groupe_non_remise");
  expect(alert!.title).toContain("Demande de groupe, e-mail non reçu : 30 pers.");
  expect(alert!.title).not.toContain("Client Fictif");
  expect(alert!.body).toContain("Appelez cette personne");
  expect(alert!.href).toContain(lead!.id);
  await settleSolvedAlerts();
  expect(await unread("groupe_non_remise")).toBe(1);
  await db.update(schema.leads).set({ stage: "contacte" }).where(eq(schema.leads.id, lead!.id));
  await settleSolvedAlerts();
  expect(await unread("groupe_non_remise")).toBe(0);
});

it("adresse de son propre compte refusée : dit une fois dans la cloche, réglé une fois corrigée (C16-149)", async () => {
  const mine = (email: string) => db.update(schema.users).set({ email }).where(eq(schema.users.id, A.userId));
  const [me] = await db.select().from(schema.users).where(eq(schema.users.id, A.userId));
  await mine("moi@refus-definitif.invalid");
  const planners = (await bell("planning_non_remis")).length;
  for (const title of ["Planning publié : essai 1", "Planning publié : essai 2"]) {
    await db.transaction((tx) => dispatchNotification(tx, A.org.id, [A.userId], { category: "planning", title }));
    await deliverOutbox(A.org.id);
  }
  const [alert, ...rest] = await bell("adresse_refusee");
  expect(rest).toHaveLength(0);
  expect(alert).toMatchObject({ title: "Vos e-mails d'ALTAIR n'arrivent pas", href: "/profil", readAt: null });
  // La personne a déjà son planning dans la cloche : pas d'alerte « planning non remis » au responsable.
  expect(await bell("planning_non_remis")).toHaveLength(planners);
  // C16-150 : la seconde alerte n'a pas retenté l'adresse refusée, et l'historique le dit.
  const tried = async () =>
    (await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.toEmail, "moi@refus-definitif.invalid")))
      .length;
  expect(await tried()).toBe(1);
  const [second] = await db
    .select()
    .from(schema.notificationDeliveries)
    .where(
      and(
        eq(schema.notificationDeliveries.userId, A.userId),
        eq(schema.notificationDeliveries.title, "Planning publié : essai 2"),
        eq(schema.notificationDeliveries.channel, "email"),
      ),
    );
  expect(second).toMatchObject({ status: "echec", error: "Adresse du destinataire refusée par Gmail." });
  // Une alerte de sécurité et l'essai demandé tentent toujours l'envoi ; trois jours après, tout est essayé de nouveau.
  const say = (category: string, title: string) =>
    db.transaction((tx) => dispatchNotification(tx, A.org.id, [A.userId], { category, kind: category, title }));
  expect((await say("securite", "Mot de passe changé")).email).toBe(1);
  await deliverOutbox(A.org.id);
  expect((await say("planning", "Planning publié : essai 3")).email).toBe(0);
  await db
    .update(schema.emailOutbox)
    .set({ createdAt: new Date(Date.now() - 4 * 86_400_000) })
    .where(eq(schema.emailOutbox.toEmail, "moi@refus-definitif.invalid"));
  expect((await say("planning", "Planning publié : essai 4")).email).toBe(1);
  await settleSolvedAlerts();
  expect(await unread("adresse_refusee")).toBe(1);
  await mine(me!.email);
  expect((await say("planning", "Planning publié : essai 5")).email).toBe(1);
  await settleSolvedAlerts();
  expect(await unread("adresse_refusee")).toBe(0);
});

it("rapport ou alerte écrits à un membre hors du centre : il apprend que son adresse est refusée (C16-352)", async () => {
  await db.delete(schema.notificationDeliveries).where(eq(schema.notificationDeliveries.userId, A.userId));
  const [me] = await db.select().from(schema.users).where(eq(schema.users.id, A.userId));
  const before = (await bell("adresse_refusee")).length;
  const to = "rapport@refus-definitif.invalid";
  await db.update(schema.users).set({ email: to }).where(eq(schema.users.id, A.userId));
  // Même adresse, mais e-mail d'un client : rien.
  await enqueueMail(db, A.org.id, { kind: "campagne", to, subject: "Offre", text: "Offre" });
  await deliverOutbox(A.org.id);
  expect(await bell("adresse_refusee")).toHaveLength(before);
  await enqueueMail(db, A.org.id, { kind: "rapport_marketing", to, subject: "Rapport du mois", text: "Rapport" });
  await deliverOutbox(A.org.id);
  const alerts = await bell("adresse_refusee");
  expect(alerts).toHaveLength(before + 1);
  expect(alerts[0]!.body).toContain(to);
  await db.update(schema.users).set({ email: me!.email }).where(eq(schema.users.id, A.userId));
});

/** Accès d'un contrôleur et son e-mail, écrits ensemble comme par createAdminShare. */
async function giveDossier(to: string, o: { ageH?: number; hours?: number } = {}) {
  const token = randomBytes(32).toString("base64url");
  const createdAt = new Date(Date.now() - (o.ageH ?? 0) * 3_600_000);
  const [share] = await db
    .insert(schema.inspectionShares)
    .values({
      organizationId: A.org.id,
      establishmentId: est,
      inspectorCode: "urssaf",
      tokenHash: createHash("sha256").update(token).digest("hex"),
      label: to,
      createdBy: A.userId,
      createdByName: "Alex",
      expiresAt: new Date(createdAt.getTime() + (o.hours ?? 24) * 3_600_000),
      scope: "administratif",
      periodFrom: "2026-01-01",
      periodTo: "2026-01-31",
      createdAt,
    })
    .returning();
  const [mail] = await db
    .insert(schema.emailOutbox)
    .values({
      organizationId: A.org.id,
      kind: "dossier_controle_lien",
      toEmail: to,
      subject: "Votre dossier de contrôle",
      text: `Bonjour\nhttps://altair.test/controle#jeton=${token}\n`,
      createdAt,
    })
    .returning();
  return { share: share!.id, mail: mail!.id };
}
const mailRow = async (id: string) =>
  (await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.id, id)))[0]!;

it("dossier de contrôle resté trois heures en file : il part tant que son lien est valable (C16-183)", async () => {
  const live = await giveDossier("controle1@test.local", { ageH: 3 });
  const [card] = await db
    .insert(schema.emailOutbox)
    .values({
      organizationId: A.org.id,
      kind: "carte_fidelite_lien",
      toEmail: "client@test.local",
      subject: "Votre carte",
      text: "https://altair.test/carte/secret",
      createdAt: new Date(Date.now() - 3 * 3_600_000),
    })
    .returning();
  await deliverAllPending();
  for (const id of [live.mail, card!.id])
    expect(await mailRow(id)).toMatchObject({ status: "envoye", text: "(lien masqué après envoi)" });

  // Accès coupé : rien ne part, et celui qui l'a coupé n'a rien à apprendre. Accès expiré : il est prévenu.
  const cut = await giveDossier("controle2@test.local");
  await db
    .update(schema.inspectionShares)
    .set({ revokedAt: new Date() })
    .where(eq(schema.inspectionShares.id, cut.share));
  await deliverOutbox(A.org.id);
  expect(await mailRow(cut.mail)).toMatchObject({ status: "echec", text: "(lien expiré)" });
  expect(await bell("dossier_non_remis")).toHaveLength(0);
  const late = await giveDossier("controle3@test.local", { ageH: 2, hours: 1 });
  await deliverOutbox(A.org.id);
  expect(await mailRow(late.mail)).toMatchObject({ status: "echec", text: "(lien expiré)" });
  expect(await bell("dossier_non_remis")).toHaveLength(1);
});

it("carte de fidélité restée plus de 7 jours en file : son lien n'est pas gardé", async () => {
  const [old] = await db
    .insert(schema.emailOutbox)
    .values({
      organizationId: A.org.id,
      kind: "carte_fidelite_lien",
      toEmail: "client@test.local",
      subject: "Votre carte",
      text: "https://altair.test/carte/secret",
      createdAt: new Date(Date.now() - 8 * 86_400_000),
    })
    .returning();
  await deliverAllPending();
  expect(await mailRow(old!.id)).toMatchObject({ status: "echec", text: "(lien masqué après envoi)" });
});

it("dossier de contrôle refusé : celui qui l'a donné est prévenu, jusqu'à un nouvel accès (C16-184)", async () => {
  await db.delete(N).where(eq(N.kind, "dossier_non_remis"));
  await giveDossier("controleur@refus-definitif.invalid");
  await deliverOutbox(A.org.id);
  expect(await bell("dossier_non_remis")).toMatchObject([
    {
      userId: A.userId,
      title: "Dossier de contrôle non reçu par le contrôleur",
      href: `/administratif/controles/urssaf?e=${est}`,
      readAt: null,
    },
  ]);
  await settleSolvedAlerts();
  expect(await unread("dossier_non_remis")).toBe(1);
  await giveDossier("controleur@test.local");
  await settleSolvedAlerts();
  expect(await unread("dossier_non_remis")).toBe(0);
});

it("base indisponible juste après l'envoi : l'e-mail est noté parti et ne repart pas (C16-185)", async () => {
  await deliverOutbox(A.org.id); // reste des essais précédents
  await enqueueMail(db, A.org.id, { kind: "test", to: "une-fois@test.local", subject: "Une fois", text: "Bonjour" });
  await db.execute(sql`create sequence essai_envoi_note`);
  await db.execute(sql`create function essai_envoi_note() returns trigger language plpgsql as $$
    begin if nextval('essai_envoi_note') = 1 then raise exception 'base indisponible'; end if; return new; end $$`);
  await db.execute(sql`create trigger essai_envoi_note before update on email_outbox for each row
    when (new.status = 'envoye' and new.to_email = 'une-fois@test.local') execute function essai_envoi_note()`);
  try {
    expect(await deliverOutbox(A.org.id)).toEqual({ sent: 1, failed: 0 });
  } finally {
    await db.execute(sql`drop trigger essai_envoi_note on email_outbox`);
    await db.execute(sql`drop function essai_envoi_note()`);
    await db.execute(sql`drop sequence essai_envoi_note`);
  }
  const [m] = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.toEmail, "une-fois@test.local"));
  expect(m).toMatchObject({ status: "envoye", attempts: 1, lastError: null });
});

it("C16-223 : document jamais signé, celui qui l'a envoyé l'apprend une fois quand le lien expire", async () => {
  await address("lea@test.local");
  const { id } = await requestSignature(A.ctx, emp, "contrat", contractId);
  await deliverOutbox(A.org.id);
  const R = schema.signatureRequests;
  const expire = (ago: string) =>
    db.execute(sql`update signature_requests set expires_at = now() - ${ago}::interval where id = ${id}`);
  const run = (hour = 10) => runExpiredSignatures(new Date(), hour);
  expect(await run()).toEqual({ told: 0 });
  await expire("1 hour");
  expect(await run(22)).toEqual({ told: 0 });

  // Sujet coupé partout : rien n'est noté, l'alerte reste à dire.
  const cut = (enabled: boolean) =>
    Promise.all(
      (["in_app", "push"] as const).map((channel) =>
        setPreference(A.ctx, { category: "documents_rh", channel, enabled }),
      ),
    );
  await cut(false);
  expect(await run()).toEqual({ told: 0 });
  await cut(true);
  expect(await run()).toEqual({ told: 1 });
  expect(await run()).toEqual({ told: 0 });
  const [n, ...more] = await bell("signature_expiree");
  expect(more).toHaveLength(0);
  expect(n!.title).toBe("Document non signé à temps : Léa Fictive");
  expect(n!.href).toContain(`/equipe/${emp}?onglet=documents`);
  expect(n!.body).not.toMatch(/contrat/i);
  await settleSolvedAlerts();
  expect(await unread("signature_expiree")).toBe(1);

  // Renvoyé : réglé. S'il expire de nouveau, c'est dit de nouveau.
  await resendSignature(A.ctx, id);
  await settleSolvedAlerts();
  expect(await unread("signature_expiree")).toBe(0);
  await db.execute(sql`update notification_deliveries set created_at = created_at - interval '1 hour'`);
  await db.execute(sql`update signature_requests set events = (select jsonb_agg(case when x ->> 'event' = 'expiration'
    then jsonb_set(x, '{at}', to_jsonb((now() - interval '15 days')::text)) else x end) from jsonb_array_elements(events) x) where id = ${id}`);
  await expire("1 hour");
  expect(await run()).toEqual({ told: 1 });
  // Périmé avant la fenêtre : la fiche le dit, le téléphone ne sonne pas pour de l'ancien.
  await expire("4 days");
  expect(await run()).toEqual({ told: 0 });
  await cancelSignature(A.ctx, id);
  await settleSolvedAlerts();
  expect(await unread("signature_expiree")).toBe(0);
  const [r] = await db.select({ events: R.events }).from(R).where(eq(R.id, id));
  expect(r!.events.filter((e) => e.event === "expiration")).toHaveLength(2);
});

it("C16-224 : e-mails abandonnés après 7 jours, un seul message par jour qui les compte tous", async () => {
  const O = schema.emailOutbox;
  await db.delete(O).where(eq(O.organizationId, A.org.id));
  await db.delete(schema.notificationDeliveries).where(eq(schema.notificationDeliveries.organizationId, A.org.id));
  await db.delete(N).where(eq(N.kind, "emails_abandonnes"));
  const now = Date.now();
  const mail = (kind: string, hours: number) => ({
    organizationId: A.org.id,
    kind,
    toEmail: "x@test.local",
    subject: "S",
    text: "t",
    createdAt: new Date(now - 7 * 86_400_000 - hours * 3_600_000),
  });
  await db.insert(O).values([mail("planning", 1), mail("planning", 2), mail("invitation", 1), mail("test", 1)]);
  await deliverAllPending(db, new Date(now));
  const [n] = await bell("emails_abandonnes");
  expect(n!.body).toMatch(/^3 e-mails abandonnés après 7 jours d'attente : Planning \(2\), Invitation\./);
  // Un quatrième, deux heures plus tard : pas de second message le même jour.
  await db.insert(O).values([mail("devis", -2)]);
  await deliverAllPending(db, new Date(now + 3 * 3_600_000));
  expect(await bell("emails_abandonnes")).toHaveLength(1);
  // Le lendemain, il est dit, seul, et l'ancien message ne reste pas à côté.
  expect(await tellAbandonedMails(new Date(now + 25 * 3_600_000))).toBe(1);
  const [second] = await bell("emails_abandonnes");
  expect(second!.body).toMatch(/^1 e-mail abandonné .* : Devis\./);
  await settleSolvedAlerts();
  expect(await unread("emails_abandonnes")).toBe(1);
  expect(await tellAbandonedMails(new Date(now + 50 * 3_600_000))).toBe(0);
});

it("C16-227 : délier la boîte dit combien d'e-mails en attente ne partiront pas", async () => {
  const later = new Date(Date.now() + 3_600_000);
  for (const to of ["a@test.local", "b@test.local"])
    await enqueueMail(db, A.org.id, { kind: "planning", to, subject: "S", text: "t", notBefore: later });
  expect(await disconnectMail(A.ctx)).toBe(2);
  expect(await disconnectMail(A.ctx)).toBe(0);
});
