import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull, like, ne } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier, updateSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { revokeEmployeeAccess } from "@/lib/services/team/employee-acces";
import { removeMember } from "@/lib/services/account/members";
import { createEmployee, updateEmployee } from "@/lib/services/team/team";
import { endContract } from "@/lib/services/team/team-contrats";
import { runEmployeeExits } from "@/lib/services/team/employee-exit";
import { runExitNotices } from "@/lib/services/team/depart-annonce";
import { deliverOutbox } from "@/lib/services/core/mail-envoi";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { addDays, mondayOf } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { createUser } from "@/lib/services/core/auth";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Adresse corrigée pendant l'attente, et salarié qui part (C16-335 à C16-337). Données fictives, aucun envoi réseau. */
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string,
  n = 0;
const O = schema.emailOutbox,
  D = schema.notificationDeliveries;
const TODAY = todayParis();
const DAY = 86_400_000;

const mail = async (kind: string, toEmail: string, text = "Bonjour,", extra: Partial<typeof O.$inferInsert> = {}) =>
  (
    await db
      .insert(O)
      .values({ organizationId: A.org.id, kind, toEmail, subject: "Essai", text, ...extra })
      .returning()
  )[0]!.id;
const state = async (id: string) => {
  const [m] = await db.select().from(O).where(eq(O.id, id));
  return `${m!.toEmail} ${m!.status}`;
};
const person = async (opts: { email?: string; end?: string; start?: string; file?: boolean; account?: boolean }) => {
  n++;
  const e = await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Salle",
    firstName: `Essai${n}`,
    birthName: "Fictif",
    email: opts.email,
    contract: {
      kind: opts.end ? "cdd" : "cdi",
      startDate: opts.start ?? addDays(TODAY, -200),
      endDate: opts.end,
      ...(opts.end ? { cddReason: "accroissement" } : {}),
      position: "Serveur",
      weeklyHours: "39",
      hourlyRateGross: "12,50",
    } as never,
  });
  let userId: string | null = null;
  if (opts.account) {
    userId = await createUser({
      email: `essai${n}@test.local`,
      displayName: e.firstName,
      password: "MotDePasse-Essai-9",
    });
    await db.insert(schema.memberships).values({ userId, organizationId: A.org.id, role: "staff" });
    await db.update(schema.employees).set({ userId }).where(eq(schema.employees.id, e.id));
  }
  if (opts.file)
    await db.insert(schema.employeeFiles).values({
      organizationId: A.org.id,
      employeeId: e.id,
      category: "bulletin",
      title: "Bulletin fictif",
      fileName: "bulletin.pdf",
      mime: "application/pdf",
      size: 4,
      data: Buffer.from("test"),
      uploadedBy: A.userId,
    });
  const [c] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, e.id));
  return { ...e, userId: userId!, contractId: c!.id };
};
const change = (e: { id: string; firstName: string }, email: string) =>
  updateEmployee(A.ctx, e.id, {
    establishmentId: est,
    team: "Salle",
    firstName: e.firstName,
    birthName: "Fictif",
    email,
  });
const told = async (userId: string) =>
  (
    await db
      .select({ title: D.title })
      .from(D)
      .where(
        and(
          eq(D.userId, userId),
          like(D.title, "Votre accès à ALTAIR %"),
          eq(D.channel, "email"),
          ne(D.status, "desactive"),
        ),
      )
  ).map((x) => x.title);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Adresses");
  await db.insert(schema.integrationConnections).values({
    organizationId: A.org.id,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "equipe@bistrot.example", senderName: "Bistrot", appUrl: "https://altair.example" },
  });
  const co = await createCompany(A.ctx, { legalName: "Adresses SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Adresses Paris" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("adresse corrigée pendant qu'un e-mail attend", () => {
  it("salarié : ses horaires suivent la nouvelle adresse, ou ne partent pas s'il n'y en a plus (C16-335)", async () => {
    const e = await person({ email: "mal-tape@test.local" });
    const hours = await mail("planning", "mal-tape@test.local", `Bonjour ${e.firstName},\n\nVos horaires`);
    const gone = await mail("planning", "mal-tape@test.local", `Bonjour ${e.firstName},\n\nDéjà parti`, {
      status: "envoye",
    });
    const other = await mail("planning", "mal-tape@test.local", "Bonjour Quelquun,\n\nVos horaires");
    await change(e, "bonne@test.local");
    expect(await state(hours)).toBe("bonne@test.local en_attente");
    expect(await state(gone)).toBe("mal-tape@test.local envoye");
    expect(await state(other)).toBe("mal-tape@test.local en_attente");
    await change(e, "");
    expect(await state(hours)).toBe("bonne@test.local echec");
  });

  it("salarié sans accès : la semaine publiée part à l'adresse ajoutée ou corrigée (C16-351)", async () => {
    const monday = addDays(mondayOf(TODAY), 7);
    const none = await person({}),
      wrong = await person({ email: "loupe@test.local" }),
      idle = await person({ email: "repos@test.local" });
    for (const e of [none, wrong])
      await db.insert(schema.shifts).values({
        organizationId: A.org.id,
        establishmentId: est,
        employeeId: e.id,
        team: "Salle",
        date: addDays(monday, 2),
        startTime: "10:00",
        endTime: "15:00",
        breakMinutes: 0,
        position: "Serveur",
        createdBy: A.userId,
      } as never);
    await setWeekPublished(A.ctx, est, monday, true);
    const hours = (to: string) =>
      db
        .select()
        .from(O)
        .where(and(eq(O.kind, "planning"), eq(O.toEmail, to), eq(O.status, "en_attente")));
    expect((await change(none, "ajoutee@test.local")).weeksSent).toBe(1);
    expect((await hours("ajoutee@test.local"))[0]!.text).toContain("10:00 – 15:00");
    // Déjà parti chez un inconnu : envoyé de nouveau, au bon endroit.
    await db.update(O).set({ status: "envoye" }).where(eq(O.toEmail, "loupe@test.local"));
    expect((await change(wrong, "corrigee@test.local")).weeksSent).toBe(1);
    expect(await hours("corrigee@test.local")).toHaveLength(1);
    // Fiche enregistrée sans toucher à l'adresse, ou salarié sans horaires : rien.
    expect((await change(wrong, "corrigee@test.local")).weeksSent).toBe(0);
    expect((await change(idle, "repos2@test.local")).weeksSent).toBe(0);
    // Semaine retirée : ses horaires ne valent plus rien.
    await setWeekPublished(A.ctx, est, monday, false);
    expect((await change(wrong, "encore@test.local")).weeksSent).toBe(0);
  });

  it("salarié avec un accès : ses horaires sont dans son espace, aucun e-mail en plus (C16-351)", async () => {
    const monday = addDays(mondayOf(TODAY), 14);
    const e = await person({ email: "espace@test.local", account: true });
    await db.insert(schema.shifts).values({
      organizationId: A.org.id,
      establishmentId: est,
      employeeId: e.id,
      team: "Salle",
      date: monday,
      startTime: "10:00",
      endTime: "15:00",
      breakMinutes: 0,
      position: "Serveur",
      createdBy: A.userId,
    } as never);
    await setWeekPublished(A.ctx, est, monday, true);
    expect((await change(e, "espace2@test.local")).weeksSent).toBe(0);
  });

  it("document à signer : renvoyé à la nouvelle adresse, l'ancien lien ne s'ouvre plus (C16-335)", async () => {
    const e = await person({ email: "inconnu@test.local" });
    const [r] = await db
      .insert(schema.signatureRequests)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        employeeId: e.id,
        kind: "contrat",
        title: "Contrat",
        fileName: "contrat.pdf",
        employerName: "Adresses SAS",
        tokenHash: "a".repeat(64),
        documentPdf: Buffer.from("%PDF-1.4"),
        documentSha256: "b".repeat(64),
        signerEmail: "inconnu@test.local",
        createdBy: A.userId,
        expiresAt: new Date(Date.now() + 5 * DAY),
      } as never)
      .returning();
    expect((await change(e, "titulaire@test.local")).resent).toBe(1);
    const [now] = await db.select().from(schema.signatureRequests).where(eq(schema.signatureRequests.id, r!.id));
    expect(now!.signerEmail).toBe("titulaire@test.local");
    expect(now!.tokenHash).not.toBe(r!.tokenHash);
    expect(await db.$count(O, and(eq(O.signatureRequestId, r!.id), eq(O.toEmail, "titulaire@test.local")))).toBe(1);
    // Rien de plus sans nouveau changement.
    expect((await change(e, "titulaire@test.local")).resent).toBe(0);
  });

  it("fournisseur : bon de commande et avoir suivent, l'adresse partagée ne bouge pas (C16-336)", async () => {
    const s = await createSupplier(A.ctx, { name: "Primeur", email: "faux@primeur.example" });
    const order = await mail("commande_fournisseur", "faux@primeur.example");
    const credit = await mail("demande_avoir", "faux@primeur.example");
    const guest = await mail("reservation_confirmation", "faux@primeur.example");
    const [p] = await db
      .insert(schema.purchaseOrders)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        supplierId: s.id,
        status: "sent",
        expectedDate: addDays(TODAY, 3),
        number: "BC-2026-0001",
        emailedTo: "faux@primeur.example",
        emailOutboxIds: [order],
        createdBy: A.userId,
      } as never)
      .returning();
    await updateSupplier(A.ctx, s.id, { name: "Primeur", email: "vrai@primeur.example" });
    expect(await state(order)).toBe("vrai@primeur.example en_attente");
    expect(await state(credit)).toBe("vrai@primeur.example en_attente");
    expect(await state(guest)).toBe("faux@primeur.example en_attente");
    const [saved] = await db.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.id, p!.id));
    expect(saved!.emailedTo).toBe("vrai@primeur.example");

    await createSupplier(A.ctx, { name: "Primeur bis", orderEmail: "vrai@primeur.example" });
    await updateSupplier(A.ctx, s.id, { name: "Primeur", email: "autre@primeur.example" });
    expect(await state(order)).toBe("vrai@primeur.example en_attente");
  });
});

describe("salarié qui part", () => {
  const soon = addDays(TODAY, 5);
  const later = (h: number) => new Date(Date.now() + h * 3_600_000);

  it("prévenu une semaine avant, une seule fois, jamais dans les 24 heures de la saisie (C16-337)", async () => {
    const leaving = await person({ end: soon, file: true, account: true });
    const noFile = await person({ end: soon, account: true });
    const extra = await person({ start: addDays(TODAY, -2), end: soon, file: true, account: true });
    expect(await runExitNotices(new Date())).toBe(0);
    expect(await runExitNotices(later(25), { hour: 3 })).toBe(0);
    expect(await runExitNotices(later(25))).toBe(1);
    expect(await runExitNotices(later(26))).toBe(0);
    const title = `Votre accès à ALTAIR se ferme après le ${soon.split("-").reverse().join("/")}`;
    expect(await told(leaving.userId)).toEqual([title]);
    expect([...(await told(noFile.userId)), ...(await told(extra.userId))]).toEqual([]);
    const N = schema.notifications;
    const [bell] = await db.select().from(N).where(eq(N.userId, leaving.userId));
    expect(bell!.href).toBe("/mon-planning/documents");
    await settleSolvedAlerts();
    expect((await db.select().from(N).where(eq(N.id, bell!.id)))[0]!.readAt).toBeNull();
    // Contrat prolongé : l'annonce n'est plus vraie.
    await db
      .update(schema.employeeContracts)
      .set({ endDate: addDays(TODAY, 90) })
      .where(eq(schema.employeeContracts.id, leaving.contractId));
    await settleSolvedAlerts();
    expect((await db.select().from(N).where(eq(N.id, bell!.id)))[0]!.readAt).not.toBeNull();
  });

  it("sortie immédiate : un e-mail dit que l'accès est fermé et où demander ses fiches de paie", async () => {
    const e = await person({ file: true, account: true });
    await endContract(A.ctx, e.contractId, { endDate: addDays(TODAY, -1), endReason: "demission" });
    const mine = and(eq(O.toEmail, `essai${n}@test.local`), like(O.subject, "%est fermé"));
    expect(await db.$count(O, mine)).toBe(1);
    expect(await db.$count(schema.memberships, eq(schema.memberships.userId, e.userId))).toBe(0);
    // Il part vraiment, même si la personne n'est plus membre au moment de l'envoi (C16-341).
    await deliverOutbox(A.org.id, db, new Date(`${addDays(TODAY, 1)}T11:00:00Z`));
    expect((await db.select({ status: O.status }).from(O).where(mine))[0]!.status).toBe("envoye");
  });

  it("revenu plus tard : ses alertes d'avant le départ ne comptent plus comme non lues (C16-340)", async () => {
    const gone = await person({ account: true }),
      here = await person({ account: true });
    const N = schema.notifications;
    const old = (userId: string) => ({
      organizationId: A.org.id,
      userId,
      kind: "planning_publie",
      title: "Planning publié",
      href: "/mon-planning",
      createdAt: new Date(Date.now() - 120 * DAY),
    });
    await db.insert(N).values([old(gone.userId), old(here.userId)]);
    await db.delete(schema.memberships).where(eq(schema.memberships.userId, gone.userId));
    await settleSolvedAlerts();
    const unread = async (u: string) => db.$count(N, and(eq(N.userId, u), isNull(N.readAt)));
    expect([await unread(gone.userId), await unread(here.userId)]).toEqual([0, 1]);
    expect(await db.$count(N, eq(N.userId, gone.userId))).toBe(1);
  });

  it("déjà prévenu avant son dernier jour : pas de second message à la sortie", async () => {
    // Entre 23 h et minuit, « dans 25 heures » tombe deux jours plus tard : le dernier jour suit l'heure de l'annonce.
    const last = todayParis(later(25));
    const e = await person({ end: last, file: true, account: true });
    expect(await runExitNotices(later(25))).toBe(1);
    expect(await runEmployeeExits(addDays(last, 1))).toBeGreaterThan(0);
    expect(await db.$count(schema.memberships, eq(schema.memberships.userId, e.userId))).toBe(0);
    expect(await told(e.userId)).toHaveLength(1);
  });

  it("accès retiré à la main : il sait où demander ses fiches de paie, sans motif (C16-346)", async () => {
    const mine = () =>
      db
        .select({ text: O.text })
        .from(O)
        .where(and(eq(O.toEmail, `essai${n}@test.local`), eq(O.kind, "fin_acces")));
    const a = await person({ file: true, account: true });
    await revokeEmployeeAccess(A.ctx, a.id);
    expect((await mine()).map((m) => m.text)).toEqual([expect.stringContaining("Votre accès à ALTAIR est fermé")]);
    expect((await mine())[0]!.text).not.toContain("contrat");
    // Depuis « Équipe et accès » aussi ; sans document, rien.
    const b = await person({ file: true, account: true });
    const [m] = await db.select().from(schema.memberships).where(eq(schema.memberships.userId, b.userId));
    await removeMember(A.ctx, m!.id);
    expect(await mine()).toHaveLength(1);
    const c = await person({ account: true });
    await revokeEmployeeAccess(A.ctx, c.id);
    expect(await mine()).toEqual([]);
  });

  it("restaurant sans boîte : l'e-mail ne propose pas de répondre à ALTAIR (C16-347)", async () => {
    const C = schema.integrationConnections;
    const T = await makeTenant("Exploitant");
    await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, T.org.id));
    await db
      .update(C)
      .set({ organizationId: T.org.id })
      .where(and(eq(C.organizationId, A.org.id), eq(C.provider, "gmail")));
    await db
      .insert(schema.platformSettings)
      .values({ id: 1, mailOrganizationId: T.org.id })
      .onConflictDoUpdate({ target: schema.platformSettings.id, set: { mailOrganizationId: T.org.id } });
    const e = await person({ file: true, account: true });
    await revokeEmployeeAccess(A.ctx, e.id);
    const [m] = await db
      .select()
      .from(O)
      .where(eq(O.toEmail, `essai${n}@test.local`));
    expect(m!.text).toContain("demandez-les à votre responsable");
    expect(m!.text).not.toContain("répondez");
  });
});
