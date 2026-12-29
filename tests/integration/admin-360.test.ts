import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { withTenant } from "@/lib/db/tenant";
import { PURGED_SIGNUP_NAME } from "@/lib/platform/client-filters";
import {
  ACCOUNT_GLOBAL_MAX_FAILURES,
  MAX_FAILED_LOGINS,
  THROTTLE_MAX_FAILURES,
  hashPassword,
  login,
} from "@/lib/services/core/auth";
import { writeAudit } from "@/lib/services/core/audit";
import {
  createEstablishmentGroup,
  deleteEstablishmentGroup,
  renameEstablishmentGroup,
  setGroupEstablishments,
} from "@/lib/services/account/establishment-groups";
import { adminJournal, exportAdminJournal, listPlatformAdministrators } from "@/lib/services/platform/admin-journal";
import { dataRoom, dataRoomCsv } from "@/lib/services/platform/data-room";
import { dbActivity } from "@/lib/services/platform/db-explorer";
import {
  clientUpcomingTables,
  clientUsage,
  closeAccountSessions,
  correctAccountEmail,
  searchAccounts,
  sendAccountResetLink,
  setClientModules,
  unlockAccount,
} from "@/lib/services/platform/platform-accounts";
import { PlatformAccessError, PlatformActionError, listPlatformOrganizations } from "@/lib/services/platform/platform";
import { getPlatformClient } from "@/lib/services/platform/platform-admin";
import { ADDRESS_REFUSED } from "@/lib/mail/refus";
import { systemChecks } from "@/lib/services/platform/supervision";
import { expireStaleMails } from "@/lib/services/core/mail-envoi";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createReservation } from "@/lib/services/reservations/reservations";
import { addDays } from "@/lib/reservations/rules";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360° chantier 14 (v0.901). Comptes fictifs, aucun e-mail réel.
let A: Awaited<ReturnType<typeof makeTenant>>;
let R: Awaited<ReturnType<typeof makeTenant>>;
let C: Awaited<ReturnType<typeof makeTenant>>;
const META = { ip: "203.0.113.50", userAgent: "vitest" };
const emailOf = async (id: string) =>
  (await db.select({ e: schema.users.email }).from(schema.users).where(eq(schema.users.id, id)))[0]!.e;
const audits = (action: string) =>
  db
    .select({ org: schema.auditLog.organizationId, before: schema.auditLog.before, after: schema.auditLog.after })
    .from(schema.auditLog)
    .where(eq(schema.auditLog.action, action))
    .orderBy(schema.auditLog.createdAt);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("TEST");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, A.org.id));
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, A.userId));
  R = await makeTenant("Crêperie Émile");
  C = await makeTenant("Café");
});
afterAll(async () => {
  await pool.end();
});

describe("accès réservé", () => {
  it("chaque service refuse un compte de restaurant", async () => {
    for (const call of [
      () => searchAccounts(R.userId, {}),
      () => unlockAccount(R.userId, C.userId),
      () => sendAccountResetLink(R.userId, C.userId),
      () => closeAccountSessions(R.userId, C.userId),
      () => correctAccountEmail(R.userId, C.userId, { email: "autre@essai.test", reason: "au téléphone" }),
      () => exportAdminJournal(R.userId, {}),
      () => setClientModules(R.userId, C.org.id, ["haccp"]),
      () => clientUsage(R.userId, C.org.id),
      () => adminJournal(R.userId),
      () => listPlatformAdministrators(R.userId),
    ])
      await expect(call()).rejects.toBeInstanceOf(PlatformAccessError);
  });
});

describe("comptes de tous les restaurants", () => {
  it("retrouve une personne par son restaurant (accents ignorés) ou son e-mail, même depuis une organisation liée", async () => {
    const byName = await withTenant(A.org.id, () => searchAccounts(A.userId, { q: "creperie emile" }));
    expect(byName.items.map((x) => x.id)).toEqual([R.userId]);
    expect(byName.items[0]).toMatchObject({ lock: null, disabled: false, platformAdmin: false });
    expect(byName.items[0]!.restaurants).toEqual([
      { id: R.org.id, name: "Crêperie Émile", role: "owner", suspended: false },
    ]);
    expect((await searchAccounts(A.userId, { q: await emailOf(C.userId) })).items.map((x) => x.id)).toEqual([C.userId]);
    expect((await searchAccounts(A.userId, { q: "100%_introuvable" })).total).toBe(0);
    // Trouvé par son nom d'utilisateur : l'écran le montre, sinon rien n'explique le résultat (C14-083).
    await db.update(schema.users).set({ username: "camille.essai" }).where(eq(schema.users.id, C.userId));
    const byLogin = await searchAccounts(A.userId, { q: "camille.essai" });
    expect(byLogin.items.map((x) => [x.id, x.username])).toEqual([[C.userId, "camille.essai"]]);
    expect((await searchAccounts(A.userId, { page: 99 })).page).toBe(1);
    expect((await searchAccounts(A.userId, { filter: "desactives" })).total).toBe(0);
  });

  it("montre une connexion bloquée, la débloque, l'écrit au journal du restaurant", async () => {
    const email = await emailOf(R.userId);
    for (let i = 0; i < MAX_FAILED_LOGINS; i++) await login(email, "mauvais", { ip: `198.51.100.7`, userAgent: null });
    const locked = await searchAccounts(A.userId, { filter: "bloques" });
    expect(locked.items.map((x) => [x.id, x.lock])).toEqual([[R.userId, "verrou"]]);
    // Le nombre de chaque filtre se lit sans l'ouvrir (C14-233).
    const { counts, total } = await searchAccounts(A.userId, {});
    expect(counts).toMatchObject({ tous: total, bloques: 1, desactives: 0 });
    expect((await searchAccounts(A.userId, { filter: "jamais" })).total).toBe(counts.jamais);
    expect(await unlockAccount(A.userId, R.userId, META)).toEqual({ wasLocked: true });
    expect((await searchAccounts(A.userId, { filter: "bloques" })).total).toBe(0);
    expect(await unlockAccount(A.userId, R.userId, META)).toEqual({ wasLocked: false });
    expect(await audits("platform.account_unlock")).toEqual([
      { org: R.org.id, before: { blocage: "verrou" }, after: { blocage: null } },
    ]);
  });

  it("adresse refusée par la messagerie : dite sur le compte et la fiche, jusqu'à ce qu'un e-mail arrive (C14-285)", async () => {
    const O = schema.emailOutbox;
    const to = await emailOf(C.userId);
    const mail = (minutes: number, v: Partial<typeof O.$inferInsert>) => {
      const at = new Date(Date.now() - minutes * 60_000);
      return db.insert(O).values({
        organizationId: A.org.id,
        kind: "mot_de_passe_plateforme",
        toEmail: to.toUpperCase(),
        subject: "Essai",
        text: "Essai",
        createdAt: at,
        sentAt: at,
        ...v,
      });
    };
    const refuses = async () => (await searchAccounts(A.userId, { filter: "refuses" })).items.map((x) => x.id);
    // Boîte pleine : l'adresse existe, rien à corriger.
    await mail(400, { status: "echec", lastError: "Boîte de réception du destinataire pleine." });
    expect(await refuses()).toEqual([]);
    await mail(300, { status: "echec", lastError: ADDRESS_REFUSED });
    expect(await refuses()).toEqual([C.userId]);
    const all = await searchAccounts(A.userId, {});
    expect(all.counts.refuses).toBe(1);
    expect(all.items.filter((x) => x.mailRefusedAt).map((x) => x.id)).toEqual([C.userId]);
    const member = async () => (await getPlatformClient(A.userId, C.org.id)).members.find((m) => m.userId === C.userId);
    expect(await member()).toMatchObject({ mailRefused: true });
    // Lien renvoyé à l'instant : l'avis de non-remise n'est pas encore revenu, ce n'est pas une preuve.
    await mail(5, { status: "envoye" });
    expect(await refuses()).toEqual([C.userId]);
    await mail(120, { status: "envoye" });
    expect(await refuses()).toEqual([]);
    expect(await member()).toMatchObject({ mailRefused: false });
    await db.delete(O).where(eq(O.organizationId, A.org.id));
  });

  it("Wi-Fi du restaurant bloqué par les essais des autres : la personne refusée se voit et se débloque (C14-279)", async () => {
    const TEST_PASSWORD = "Un-Bon-Mot-De-Passe-14";
    const passwordHash = await hashPassword(TEST_PASSWORD);
    await db.update(schema.users).set({ passwordHash }).where(eq(schema.users.id, R.userId));
    const wifi = { ip: "198.51.100.60", userAgent: null };
    for (let i = 0; i < THROTTLE_MAX_FAILURES; i++) await login(`collegue${i}@exemple.test`, "mauvais", wifi);
    const email = await emailOf(R.userId);
    expect((await searchAccounts(A.userId, { filter: "bloques" })).total).toBe(0);
    for (let i = 0; i < 3; i++)
      expect(await login(email, TEST_PASSWORD, wifi)).toMatchObject({ ok: false, reason: "throttled" });
    // Un seul refus au journal par quart d'heure, et seulement la personne refusée est montrée.
    expect(await audits("auth.throttled")).toHaveLength(1);
    const { items } = await searchAccounts(A.userId, { filter: "bloques" });
    expect(items.map((x) => [x.id, x.lock])).toEqual([[R.userId, "reseau"]]);
    expect(await unlockAccount(A.userId, R.userId, META)).toEqual({ wasLocked: true });
    expect((await searchAccounts(A.userId, { filter: "bloques" })).total).toBe(0);
    expect(await login(email, TEST_PASSWORD, wifi)).toMatchObject({ ok: true });
  });

  it("compte visé depuis plusieurs adresses IP : signalé comme protégé", async () => {
    const email = await emailOf(C.userId);
    for (let i = 0; i < ACCOUNT_GLOBAL_MAX_FAILURES; i++)
      await login(email, "mauvais", { ip: `198.51.100.${100 + i}`, userAgent: null });
    expect((await searchAccounts(A.userId, { q: email })).items[0]!.lock).toBe("protection");
    // Connexion réussie sur un appareil connu : compteur du compte à zéro, autres appareils toujours bloqués (C14-104).
    await db.update(schema.users).set({ failedLoginCount: 0 }).where(eq(schema.users.id, C.userId));
    expect((await searchAccounts(A.userId, { filter: "bloques" })).items.map((x) => x.id)).toEqual([C.userId]);
    await unlockAccount(A.userId, C.userId, META);
    expect((await searchAccounts(A.userId, { q: email })).items[0]!.lock).toBeNull();
  });

  it("lien de mot de passe : jamais pour un administrateur ALTAIR ni un compte désactivé, dit quand rien n'est parti", async () => {
    await expect(sendAccountResetLink(A.userId, A.userId, META)).rejects.toThrow(/administrateur ALTAIR/);
    await expect(sendAccountResetLink(A.userId, "pas-un-id", META)).rejects.toBeInstanceOf(PlatformActionError);
    await expect(unlockAccount(A.userId, crypto.randomUUID(), META)).rejects.toBeInstanceOf(PlatformActionError);
    // Aucune boîte d'envoi dans ce test : rien ne part, et l'écran le dit.
    expect(await sendAccountResetLink(A.userId, R.userId, META)).toMatchObject({ sent: false });
    expect(await audits("platform.account_reset_link")).toEqual([
      { org: R.org.id, before: null, after: { emailed: false } },
    ]);
    await db.update(schema.users).set({ disabledAt: new Date() }).where(eq(schema.users.id, C.userId));
    await expect(unlockAccount(A.userId, C.userId, META)).rejects.toThrow(/désactivé/);
    expect((await searchAccounts(A.userId, { filter: "desactives" })).items.map((x) => x.id)).toEqual([C.userId]);
    await db.update(schema.users).set({ disabledAt: null }).where(eq(schema.users.id, C.userId));
  });
});

describe("modules et usage d'un client", () => {
  it("change les modules, au moins un, sans ligne de journal quand rien ne change", async () => {
    await expect(setClientModules(A.userId, R.org.id, [])).rejects.toThrow(/au moins un module/);
    await expect(setClientModules(A.userId, R.org.id, ["haccp", "paie"])).rejects.toBeInstanceOf(PlatformActionError);
    expect(await setClientModules(A.userId, R.org.id, ["rh", "haccp"], META)).toEqual({
      packs: ["haccp", "rh"],
      changed: true,
    });
    expect((await setClientModules(A.userId, R.org.id, ["haccp", "rh"], META)).changed).toBe(false);
    // Le restaurant a ajouté Achats pendant que la page était ouverte : gardé (C14-088).
    const set = (modulePacks: string[]) =>
      db.update(schema.organizations).set({ modulePacks }).where(eq(schema.organizations.id, R.org.id));
    await set(["haccp", "rh", "achats"]);
    const seen = ["haccp", "rh"];
    expect((await setClientModules(A.userId, R.org.id, ["haccp", "rh"], { ...META, seen })).changed).toBe(false);
    // Il a retiré HACCP, l'administration retire RH : il ne resterait rien, refusé.
    await set(["rh"]);
    await expect(setClientModules(A.userId, R.org.id, ["haccp"], { ...META, seen })).rejects.toThrow(/entre-temps/);
    await set(["haccp", "rh"]);
    const log = await audits("platform.module_packs");
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ org: R.org.id, after: { packs: ["haccp", "rh"] } });
  });

  it("usage sur 30 jours : actions du restaurant seulement, ni connexions ni administration", async () => {
    const act = (action: string, source = "web") =>
      writeAudit(db, { organizationId: R.org.id, userId: R.userId, action, entityType: "x", source });
    await act("temperature.record");
    await act("temperature.record");
    await act("planning.publish");
    await act("auth.login");
    await act("stock.recompute", "systeme");
    // Réponse d'ALTAIR à une demande : écrite chez le client, ce n'est pas son activité (C14-044).
    await writeAudit(db, {
      organizationId: C.org.id,
      userId: A.userId,
      action: "feedback.answer",
      entityType: "feedback",
      source: "web",
    });
    const u = await clientUsage(A.userId, R.org.id);
    expect(u).toMatchObject({ people30: 1, actions30: 3, requests: { total: 0, waiting: 0 } });
    expect(u.modules).toEqual([
      { module: "HACCP", actions: 2 },
      { module: "RH & Planning", actions: 1 },
    ]);
    expect(u.lastActionAt).toBeInstanceOf(Date);
    expect(u.upcomingTables).toBe(0);
    const idle = await clientUsage(A.userId, C.org.id);
    expect(idle).toMatchObject({ lastActionAt: null, people30: 0, actions30: 0, modules: [] });
  });
});

describe("réservations à venir d'un client (C14-276)", () => {
  it("comptées pour l'administrateur seul, sans les passées, les annulées ni celles d'un autre client", async () => {
    const company = await createCompany(C.ctx, { legalName: "Café Fictif" });
    const est = await createEstablishment(C.ctx, { companyId: company.id, name: "Café" });
    const table = { establishmentId: est.id, time: "20:00", covers: 2, name: "Client Fictif", phone: "0600000000" };
    const day = (n: number) => addDays(todayParis(), n);
    await createReservation(C.ctx, { ...table, day: day(2) });
    await createReservation(C.ctx, { ...table, day: day(3) });
    const annulee = await createReservation(C.ctx, { ...table, day: day(4) });
    await db
      .update(schema.reservations)
      .set({ status: "annulee" })
      .where(eq(schema.reservations.id, annulee.reservation.id));
    expect((await clientUsage(A.userId, C.org.id)).upcomingTables).toBe(2);
    expect(await clientUpcomingTables(A.userId, C.org.id)).toBe(2);
    expect(await clientUpcomingTables(A.userId, R.org.id)).toBe(0);
    await expect(clientUpcomingTables(R.userId, C.org.id)).rejects.toThrow(PlatformAccessError);
  });
});

describe("journal de l'administration", () => {
  it("tous les clients, du plus récent au plus ancien, les consultations à part", async () => {
    await writeAudit(db, {
      organizationId: null,
      userId: A.userId,
      action: "platform.db_view",
      entityType: "platform",
    });
    const all = await adminJournal(A.userId);
    expect(all.lines.every((l) => l.label !== "Base de données consultée")).toBe(true);
    expect(all.lines[0]!.label).toBe("Réponse d'ALTAIR à une demande");
    expect(all.lines[1]).toMatchObject({
      label: "Modules changés par ALTAIR",
      client: { id: R.org.id, name: "Crêperie Émile", deleted: false },
    });
    expect(all.lines[1]!.detail).toContain("→ HACCP, RH & Planning");
    expect((await adminJournal(A.userId, { kind: "consultations" })).total).toBe(1);
    expect((await adminJournal(A.userId, { kind: "comptes" })).total).toBe(4);
    expect((await adminJournal(A.userId, { kind: "clients", q: "emile" })).total).toBe(1);
    expect((await adminJournal(A.userId, { q: "cafe" })).lines.map((l) => l.label)).toEqual([
      "Réponse d'ALTAIR à une demande",
      "Connexion débloquée par ALTAIR",
    ]);
  });

  it("une ligne de groupe donne le nom du groupe", async () => {
    const g = await createEstablishmentGroup(A.userId, "Groupe fictif");
    await deleteEstablishmentGroup(A.userId, (await createEstablishmentGroup(A.userId, "Ancien")).id);
    await setGroupEstablishments(A.userId, g.id, []);
    const j = await adminJournal(A.userId, { kind: "groupes" });
    expect(j.lines.map((l) => l.detail)).toEqual(expect.arrayContaining(["Groupe fictif", "Ancien"]));
    expect(j.lines.every((l) => l.client === null)).toBe(true);
    // Le groupe encore là s'ouvre depuis sa ligne ; celui qui est supprimé n'a plus de page (C14-237).
    expect(j.lines.find((l) => l.detail === "Groupe fictif")!.href).toBe(`/plateforme/groupes/${g.id}`);
    expect(j.lines.filter((l) => l.detail === "Ancien").every((l) => l.href === null)).toBe(true);
    // Un jour précis, à l'heure de Paris (C14-236).
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
    const of = async (since: string, until: string) =>
      (await adminJournal(A.userId, { kind: "groupes", since, until })).total;
    expect(await of(today, today)).toBe(j.total);
    expect(await of("2020-01-01", "2020-01-02")).toBe(0);
    expect(await of("pas une date", "")).toBe(j.total);
  });

  it("recherche par nom de groupe, même renommé ou supprimé, et le détail garde le nom (C14-070)", async () => {
    const g = await createEstablishmentGroup(A.userId, "Les Halles");
    await renameEstablishmentGroup(A.userId, g.id, "Marché Neuf");
    await writeAudit(db, {
      organizationId: null,
      userId: A.userId,
      action: "platform.group_manager_add",
      entityType: "establishment_group",
      entityId: g.id,
      after: { emailed: true },
    });
    const old = await createEstablishmentGroup(A.userId, "Vieux Port");
    await deleteEstablishmentGroup(A.userId, old.id);
    const details = async (q: string) =>
      (await adminJournal(A.userId, { kind: "groupes", q })).lines.map((l) => l.detail);
    expect(await details("marche")).toEqual([
      "Groupe Marché Neuf · E-mail envoyé",
      "Les Halles → Marché Neuf",
      "Les Halles",
    ]);
    expect(await details("vieux port")).toEqual(["Vieux Port", "Vieux Port"]);
    expect(await details("groupe inexistant")).toEqual([]);
  });

  it("réponse à une demande et adresse des mercuriales d'un groupe y figurent, pas celle d'un restaurant (C14-045)", async () => {
    const g = await createEstablishmentGroup(A.userId, "Groupe mercuriale");
    const adresse = (entityType: string, entityId: string, organizationId: string | null) =>
      writeAudit(db, { organizationId, userId: A.userId, action: "price_list_inbox.create", entityType, entityId });
    await adresse("establishment_group", g.id, null);
    await adresse("establishment", R.org.id, R.org.id);
    const j = await adminJournal(A.userId, { kind: "groupes", q: "" });
    expect(j.lines.filter((l) => l.label.startsWith("Adresse des mercuriales")).map((l) => l.detail)).toEqual([
      "Groupe mercuriale",
    ]);
    const clients = await adminJournal(A.userId, { kind: "clients" });
    expect(clients.lines.find((l) => l.label === "Réponse d'ALTAIR à une demande")?.client?.id).toBe(C.org.id);
    expect((await adminJournal(A.userId)).lines.map((l) => l.label)).toContain("Réponse d'ALTAIR à une demande");
  });

  it("liste les administrateurs ALTAIR", async () => {
    expect(await listPlatformAdministrators(A.userId)).toEqual([
      expect.objectContaining({ id: A.userId, active: true, codeActive: false }),
    ]);
  });

  it("« Qui a fait quoi » : pages sans doublon ni trou", async () => {
    const p1 = await dbActivity(A.userId, { limit: 3 });
    const p2 = await dbActivity(A.userId, { limit: 3, page: 2 });
    expect(p1.events).toHaveLength(3);
    expect(p1.more).toBe(true);
    expect(p2.events.filter((e) => p1.events.some((x) => x.id === e.id))).toEqual([]);
    expect((await dbActivity(A.userId, { limit: 3, page: 9999 })).events).toEqual([]);
  });
});

describe("chiffres et supervision", () => {
  it("une action d'avant la note d'origine compte si une personne l'a faite, pas un automatisme", async () => {
    const N = await makeTenant("Ancien client");
    const avant = (await dataRoom(A.userId)).active.orgs30;
    await db.insert(schema.auditLog).values({ organizationId: N.org.id, action: "stock.recompute", entityType: "x" });
    expect((await dataRoom(A.userId)).active.orgs30).toBe(avant);
    await db
      .insert(schema.auditLog)
      .values({ organizationId: N.org.id, userId: N.userId, action: "shift.create", entityType: "x" });
    expect((await dataRoom(A.userId)).active.orgs30).toBe(avant + 1);
    await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, N.org.id));
  });

  it("une inscription effacée n'est plus un client, mais reste dans le parcours", async () => {
    const P = await makeTenant(PURGED_SIGNUP_NAME);
    await db
      .update(schema.organizations)
      .set({ createdVia: "inscription" })
      .where(eq(schema.organizations.id, P.org.id));
    await db
      .update(schema.organizations)
      .set({ createdVia: "inscription" })
      .where(eq(schema.organizations.id, R.org.id));
    expect((await listPlatformOrganizations(A.userId)).map((o) => o.id)).not.toContain(P.org.id);
    const d = await dataRoom(A.userId);
    expect(d.accounts.open).toBe(2);
    expect(d.cohorts.at(-1)!.size).toBe(2);
    expect(d.funnel.map((f) => [f.key, f.n])).toEqual([
      ["inscrits", 2],
      ["confirmes", 1],
      ["modules", 1],
      ["premiere", 1],
      ["actifs", 1],
    ]);
    expect(d.churn).toHaveLength(12);
    const csv = dataRoomCsv(d);
    expect(csv).toContain("Inscriptions en ligne;2");
    expect(csv).toContain("Taux de départ (%)");
  });

  it("e-mails en échec et connecteurs en panne : signalés, avec le nom du restaurant, comptés une fois", async () => {
    await db.insert(schema.emailOutbox).values({
      organizationId: R.org.id,
      kind: "test",
      toEmail: "x@example.com",
      subject: "Test",
      text: "Test",
      status: "echec",
    });
    await db
      .insert(schema.integrationConnections)
      .values({ organizationId: C.org.id, provider: "pennylane", status: "error", consecutiveFailures: 1 });
    const c = await systemChecks(A.userId);
    const mails = c.find((x) => x.code === "emails")!;
    expect(mails).toMatchObject({ status: "attention" });
    expect(mails.items).toEqual([expect.objectContaining({ label: "Crêperie Émile", organizationId: R.org.id })]);
    const conn = c.find((x) => x.code === "connecteurs")!;
    expect(conn.detail).toBe("1 en reprise espacée, 0 en essai quotidien, 0 en erreur.");
    expect(conn.items).toEqual([expect.objectContaining({ label: "Café", organizationId: C.org.id })]);
    expect(conn.items![0]!.detail).toContain("Pennylane");
    expect(c.map((x) => x.code)).toEqual(expect.arrayContaining(["disque", "memoire", "charge"]));
  });

  it("client suspendu, connecteur débranché, e-mail abandonné : ni fausse alerte, ni oubli (C14-046)", async () => {
    const O = schema.emailOutbox;
    const IC = schema.integrationConnections;
    const T = await makeTenant("Traiteur fictif");
    const old = new Date(Date.now() - 2 * 3_600_000);
    const mail = { organizationId: T.org.id, kind: "test", toEmail: "x@example.com", subject: "Test", text: "Test" };
    await db.delete(O);
    await db.delete(IC);
    await db.insert(O).values([{ ...mail, createdAt: old }]);
    await db.insert(IC).values({ organizationId: T.org.id, provider: "pennylane", status: "error" });
    const read = async () => {
      const c = await systemChecks(A.userId);
      return ["emails", "connecteurs"].map((code) => c.find((x) => x.code === code)!.status);
    };
    expect(await read()).toEqual(["attention", "attention"]);
    // Suspendu : ses e-mails attendent exprès, et personne ne peut rebrancher son connecteur.
    await db.update(schema.organizations).set({ suspendedAt: new Date() }).where(eq(schema.organizations.id, T.org.id));
    expect(await read()).toEqual(["ok", "ok"]);
    await db.update(schema.organizations).set({ suspendedAt: null }).where(eq(schema.organizations.id, T.org.id));
    // Débranché exprès après des échecs : plus une panne.
    await db.update(IC).set({ status: "disabled", consecutiveFailures: 3 });
    expect((await read())[1]).toBe("ok");
    // Resté 7 jours en file puis abandonné par le planificateur : signalé, au lieu de disparaître.
    await db.update(O).set({ createdAt: new Date(Date.now() - 7 * 86_400_000 - 60_000) });
    expect(await expireStaleMails()).toBe(1);
    const mails = (await systemChecks(A.userId)).find((x) => x.code === "emails")!;
    expect(mails.status).toBe("attention");
    expect(mails.items).toEqual([expect.objectContaining({ label: "Traiteur fictif" })]);
    await db.update(O).set({ createdAt: new Date(Date.now() - 9 * 86_400_000) });
    expect((await read())[0]).toBe("ok");
  });
});

describe("client supprimé", () => {
  it("dépannage écrit au journal du restaurant ouvert, jamais à celui d'un client supprimé (C14-055)", async () => {
    const B = await makeTenant("Brasserie");
    const old = await makeTenant("Ferme");
    await db.update(schema.organizations).set({ deletedAt: new Date() }).where(eq(schema.organizations.id, old.org.id));
    // Rattachement le plus ancien : celui du client supprimé.
    await db.insert(schema.memberships).values({
      organizationId: old.org.id,
      userId: B.userId,
      role: "staff",
      createdAt: new Date("2020-01-01"),
    });
    const email = await emailOf(B.userId);
    for (let i = 0; i < MAX_FAILED_LOGINS; i++) await login(email, "mauvais", { ip: "198.51.100.8", userAgent: null });
    expect(await unlockAccount(A.userId, B.userId, META)).toEqual({ wasLocked: true });
    expect((await audits("platform.account_unlock")).at(-1)).toMatchObject({ org: B.org.id });
    // Personne qui n'a plus aucun restaurant ouvert : introuvable, comme dans la recherche.
    await expect(unlockAccount(A.userId, old.userId, META)).rejects.toThrow(/introuvable/);
  });
});

describe("téléphone perdu ou volé (C14-257)", () => {
  const later = new Date(Date.now() + 3_600_000);
  const open = (id: string, userId: string, extra: Partial<typeof schema.sessions.$inferInsert> = {}) =>
    db.insert(schema.sessions).values({ id, userId, expiresAt: later, ...extra });
  const left = async () =>
    (await db.select({ id: schema.sessions.id }).from(schema.sessions)).map((x) => x.id).filter((x) => /^vol-/.test(x));

  it("ferme toutes ses connexions et ses notifications, pas celles des autres ni l'assistance d'ALTAIR", async () => {
    await db.delete(schema.sessions).where(eq(schema.sessions.userId, R.userId));
    await open("vol-telephone", R.userId);
    await open("vol-ordinateur", R.userId);
    await open("vol-expiree", R.userId, { expiresAt: new Date(Date.now() - 1000) });
    await open("vol-assistance", R.userId, { impersonatorUserId: A.userId });
    await open("vol-voisin", C.userId);
    const push = { p256dh: "x", auth: "x" };
    await db.insert(schema.pushSubscriptions).values([
      { ...push, organizationId: R.org.id, userId: R.userId, endpoint: "https://fcm.googleapis.com/vol-1" },
      { ...push, organizationId: C.org.id, userId: C.userId, endpoint: "https://fcm.googleapis.com/vol-2" },
    ]);
    const mine = async () =>
      (await searchAccounts(A.userId, { q: await emailOf(R.userId) })).items.find((x) => x.id === R.userId)!.sessions;
    expect(await mine()).toBe(2);
    expect(await closeAccountSessions(A.userId, R.userId, META)).toEqual({ closed: 2 });
    expect(await mine()).toBe(0);
    expect((await left()).sort()).toEqual(["vol-assistance", "vol-voisin"]);
    expect(
      (await db.select({ u: schema.pushSubscriptions.userId }).from(schema.pushSubscriptions)).map((x) => x.u),
    ).toEqual([C.userId]);
    expect(await audits("platform.account_sessions_closed")).toEqual([
      { org: R.org.id, before: null, after: { closed: 2, notifications: 1 } },
    ]);
    // Rien à fermer : rien au journal.
    expect(await closeAccountSessions(A.userId, R.userId, META)).toEqual({ closed: 0 });
    expect(await audits("platform.account_sessions_closed")).toHaveLength(1);
    await expect(closeAccountSessions(A.userId, A.userId, META)).rejects.toThrow(/administrateur ALTAIR/);
  });

  it("le journal dit de qui il s'agit, mène à son compte et se cherche par son nom (C14-258)", async () => {
    await db.update(schema.users).set({ displayName: "Zoé Fictive" }).where(eq(schema.users.id, R.userId));
    const j = await adminJournal(A.userId, { kind: "comptes", q: "zoe fictive" });
    expect(j.lines[0]).toMatchObject({
      label: "Appareils déconnectés par ALTAIR",
      detail: "Zoé Fictive · 2 connexions fermées",
      href: `/plateforme/comptes?q=${encodeURIComponent("Zoé Fictive")}`,
    });
    expect(j.lines.at(-1)!.detail).toBe("Zoé Fictive");
    expect(j.lines.every((l) => l.detail!.startsWith("Zoé Fictive"))).toBe(true);
  });

  it("le journal affiché se télécharge en entier, et le téléchargement s'écrit au journal (C14-259)", async () => {
    const { total } = await adminJournal(A.userId, { kind: "comptes" });
    const f = await exportAdminJournal(A.userId, { kind: "comptes" }, META);
    const rows = f.body.split("\r\n");
    expect(rows).toHaveLength(total + 1);
    expect(rows[0]).toBe("\ufeffDate et heure;Action;Client;Précision;Fait par");
    expect(rows[1]).toContain("Appareils déconnectés par ALTAIR;Crêperie Émile;Zoé Fictive · 2 connexions fermées");
    expect((await adminJournal(A.userId, { kind: "consultations" })).lines[0]).toMatchObject({
      label: "Journal de l'administration téléchargé",
      detail: expect.stringMatching(new RegExp(`^${f.fileName}, ${total} actions?$`)),
    });
  });
});

describe("adresse e-mail fausse ou perdue (C14-261)", () => {
  const fix = (userId: string, email: string, reason = "la personne, au téléphone") =>
    correctAccountEmail(A.userId, userId, { email, reason }, META);

  it("corrige l'adresse, annule les anciens liens, l'écrit au journal du restaurant", async () => {
    const old = await emailOf(C.userId);
    await db.insert(schema.accountInvites).values({
      userId: C.userId,
      organizationId: C.org.id,
      createdBy: C.userId,
      tokenHash: "lien-ouvert",
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    expect(await fix(C.userId, "  Bonne.Adresse@Essai.TEST ")).toMatchObject({ email: "bonne.adresse@essai.test" });
    expect(await emailOf(C.userId)).toBe("bonne.adresse@essai.test");
    const links = await db
      .select({ usedAt: schema.accountInvites.usedAt })
      .from(schema.accountInvites)
      .where(eq(schema.accountInvites.userId, C.userId));
    expect(links.every((l) => l.usedAt)).toBe(true);
    const [line] = await audits("platform.account_email");
    // Adresses masquées au journal, comme partout.
    expect(line!.org).toBe(C.org.id);
    expect(JSON.stringify(line)).toContain("masqué");
    expect(JSON.stringify(line)).not.toContain(old);
    // Le journal de l'administration dit la personne et le motif, jamais ses adresses.
    const { lines } = await adminJournal(A.userId, { kind: "comptes" });
    expect(lines[0]!.label).toBe("E-mail de connexion corrigé par ALTAIR");
    expect(lines[0]!.detail).toContain("Motif : la personne, au téléphone");
    expect(lines[0]!.detail).not.toContain("@");
  });

  it("refuse une adresse prise, mal écrite, inchangée, un motif vide, un administrateur ALTAIR", async () => {
    const before = await emailOf(C.userId);
    await db.update(schema.users).set({ email: "prise@essai.test" }).where(eq(schema.users.id, R.userId));
    await expect(fix(C.userId, "Prise@essai.test")).rejects.toThrow(/déjà utilisée/);
    await expect(fix(C.userId, "pas une adresse")).rejects.toThrow(/mal écrite/);
    await expect(fix(C.userId, before)).rejects.toThrow(/déjà l'adresse/);
    await expect(fix(C.userId, "x@essai.test", " ")).rejects.toThrow(/qui l'a demandé/);
    await expect(fix(A.userId, "x@essai.test")).rejects.toThrow(/administrateur ALTAIR/);
    expect(await emailOf(C.userId)).toBe(before);
    expect(await audits("platform.account_email")).toHaveLength(1);
  });
});
