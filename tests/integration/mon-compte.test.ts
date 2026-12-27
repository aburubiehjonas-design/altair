import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { withTenant } from "@/lib/db/tenant";
import { createSession, login } from "@/lib/services/core/auth";
import { setPreference } from "@/lib/services/core/notification-preferences";
import { PASSWORD_CHECK_MAX, changeLogin, changePassword, confirmOwnPassword } from "@/lib/services/account/account";
import { accountOverview, deleteMyAccount, exportMyAccount, renameAccount } from "@/lib/services/account/my-account";
import { disconnectDevices, listDevices } from "@/lib/services/account/connected-devices";
import { completePasswordReset, createResetToken } from "@/lib/services/account/password-reset";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { acceptInvite } from "@/lib/services/team/employee-invitations";
import { employeeAccess, grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { seal } from "@/lib/auth/secret-box";
import { connectPlatformMailbox, makeTenant, resetTestDatabase } from "./helpers";

// Audit 360° du 23/12/2026, chantier 18 : ce que chacun fait sur son propre compte.
const assistance = vi.hoisted(() => ({ on: false }));
vi.mock("@/lib/services/core/assistance-guard", async (original) => ({
  ...(await original<object>()),
  assertNotAssistance: (make: (m: string) => Error) => {
    if (assistance.on) throw make("assistance");
  },
}));

const PW = "MotDePasseTest-123";
const NEW = "UnAutreMotDePasse-456";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Safari/604.1";
const meta = { ip: "203.0.113.9", userAgent: IPHONE };
type Tenant = Awaited<ReturnType<typeof makeTenant>>;

const userRow = async (id: string) => (await db.select().from(schema.users).where(eq(schema.users.id, id)))[0]!;
const alerts = (id: string) =>
  db
    .select()
    .from(schema.notifications)
    .where(eq(schema.notifications.userId, id))
    .orderBy(desc(schema.notifications.createdAt));
const mails = (to: string) => db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.toEmail, to));
const openLinks = (id: string) =>
  db
    .select()
    .from(schema.accountInvites)
    .where(and(eq(schema.accountInvites.userId, id), isNull(schema.accountInvites.usedAt)));
const resetLink = (t: Tenant) => db.transaction((tx) => createResetToken(tx, t.org.id, t.userId, t.userId, 60_000));
const sessionOf = async (t: Tenant, ua: string) => {
  const { token } = await createSession(t.userId, { ip: "203.0.113.9", userAgent: ua });
  expect(token).toBeTruthy();
  const [s] = await db
    .select()
    .from(schema.sessions)
    .where(eq(schema.sessions.userId, t.userId))
    .orderBy(desc(schema.sessions.createdAt))
    .limit(1);
  return s!.id;
};

beforeAll(async () => {
  await resetTestDatabase();
  const box = await makeTenant("Boite");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, box.org.id));
  await connectPlatformMailbox(box.org.id);
});
afterAll(async () => {
  await pool.end();
});

describe("Mot de passe et identifiant", () => {
  it("l'identifiant choisi ne reprend pas le mot de passe en cours, et l'inverse non plus (C18-068)", async () => {
    const t = await makeTenant("Reprise");
    const { email } = await userRow(t.userId);
    const change = (login: { email?: string; username?: string }) =>
      changeLogin(t.userId, { current: PW, email, username: "", ...login }, meta);
    await expect(change({ username: "motdepassetest" })).rejects.toThrow(/contient votre nom d'utilisateur/);
    await expect(change({ email: "motdepassetest@exemple.test" })).rejects.toThrow(/contient votre adresse e-mail/);
    expect(await userRow(t.userId)).toMatchObject({ email, username: null });
    await change({ username: "marmite.bleue" });
    await expect(
      changePassword(t.userId, { current: PW, next: "Marmite.Bleue-2026", keepSessionId: t.userId }, meta),
    ).rejects.toThrow(/ne doit pas contenir votre nom d'utilisateur/);
  });

  it("limite les essais du mot de passe actuel, même envoyés ensemble, puis une réinitialisation lève le blocage", async () => {
    const t = await makeTenant("Essais");
    const tries = await Promise.allSettled(
      Array.from({ length: PASSWORD_CHECK_MAX + 3 }, () =>
        changePassword(t.userId, { current: "faux", next: NEW, keepSessionId: t.userId }, meta),
      ),
    );
    const said = tries.map((r) => (r.status === "rejected" ? String(r.reason.message) : "accepté"));
    expect(said).not.toContain("accepté");
    expect(said.filter((m) => /actuel incorrect/.test(m)).length).toBeLessThanOrEqual(PASSWORD_CHECK_MAX);
    // Même le bon mot de passe attend : sinon la limite se devine.
    await expect(changePassword(t.userId, { current: PW, next: NEW, keepSessionId: t.userId }, meta)).rejects.toThrow(
      /Trop d'essais/,
    );
    const { token } = await resetLink(t);
    await completePasswordReset(token, NEW, meta);
    await changePassword(t.userId, { current: NEW, next: `${NEW}-bis`, keepSessionId: t.userId }, meta);
  });

  it("le bon mot de passe efface les essais ratés", async () => {
    const t = await makeTenant("Distrait");
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < PASSWORD_CHECK_MAX - 1; i++)
        await expect(
          changeLogin(t.userId, { current: "faux", email: "x@test.local", username: "" }, meta),
        ).rejects.toThrow(/actuel incorrect/);
      await changeLogin(
        t.userId,
        { current: PW, email: (await userRow(t.userId)).email, username: `distrait${round}` },
        meta,
      );
    }
  });

  it("changer le mot de passe annule les liens en attente et prévient le titulaire", async () => {
    const t = await makeTenant("Liens");
    const { token } = await resetLink(t);
    expect(await openLinks(t.userId)).toHaveLength(1);
    const r = await changePassword(t.userId, { current: PW, next: NEW, keepSessionId: t.userId }, meta);
    expect(r.mailOrganizationId).toBe(t.org.id);
    expect(await openLinks(t.userId)).toHaveLength(0);
    await expect(completePasswordReset(token, `${NEW}-pirate`, meta)).rejects.toThrow();
    const [n] = await alerts(t.userId);
    expect(n!.title).toBe("Votre mot de passe a été changé");
    expect(n!.body).toContain("iPhone");
    const [m] = await mails((await userRow(t.userId)).email);
    expect(m!.subject).toContain("mot de passe a été changé");
    expect(m!.text).toContain("/mot-de-passe-oublie");
  });

  it("sujet « Sécurité du compte » coupé : l'e-mail d'un compte modifié part quand même (C13-068)", async () => {
    const t = await makeTenant("Coupe");
    await setPreference(t.ctx, { category: "securite", channel: "email", enabled: false });
    const r = await changePassword(t.userId, { current: PW, next: NEW, keepSessionId: t.userId }, meta);
    expect(r.mailOrganizationId).toBe(t.org.id);
    expect(await mails((await userRow(t.userId)).email)).toHaveLength(1);
  });

  it("changer l'e-mail prévient l'ancienne adresse, sans écrire la nouvelle en clair", async () => {
    const t = await makeTenant("Adresse");
    const old = (await userRow(t.userId)).email;
    await resetLink(t);
    await changeLogin(t.userId, { current: PW, email: "nouvelle@test.local", username: "" }, meta);
    const [m] = await mails(old);
    expect(m!.subject).toContain("e-mail de connexion a été changé");
    expect(m!.text).toContain("n…@test.local");
    expect(m!.text).not.toContain("nouvelle@test.local");
    expect(await mails("nouvelle@test.local")).toHaveLength(0);
    expect(await openLinks(t.userId)).toHaveLength(0);
  });

  it("une alerte pas encore partie suit la nouvelle adresse, pas celle de la sécurité ni celle d'un collègue (C18-060)", async () => {
    const t = await makeTenant("Suit");
    const old = (await userRow(t.userId)).email;
    const other = await makeTenant("Voisin");
    const wait = async (userId: string, category: string, subject: string, status = "en_attente") => {
      const [m] = await db
        .insert(schema.emailOutbox)
        .values({ organizationId: t.org.id, kind: "notification", toEmail: old, subject, text: "Texte", status })
        .returning();
      await db.insert(schema.notificationDeliveries).values({
        organizationId: t.org.id,
        userId,
        category,
        channel: "email",
        status,
        title: subject,
        emailOutboxId: m!.id,
      });
    };
    await wait(t.userId, "hygiene", "Frigo");
    await wait(t.userId, "securite", "Sécurité");
    await wait(t.userId, "hygiene", "Déjà parti", "envoye");
    await wait(other.userId, "hygiene", "Collègue");
    await withTenant(t.org.id, () =>
      changeLogin(t.userId, { current: PW, email: "suivie@test.local", username: "" }, meta),
    );
    expect((await mails("suivie@test.local")).map((m) => m.subject)).toEqual(["Frigo"]);
    expect((await mails(old)).map((m) => m.subject)).toEqual(
      expect.arrayContaining(["Sécurité", "Déjà parti", "Collègue"]),
    );
  });

  it("un e-mail pris dans une autre organisation donne un message clair, même sous l'isolation", async () => {
    const t = await makeTenant("Isole"),
      other = await makeTenant("Ailleurs");
    const taken = (await userRow(other.userId)).email;
    await expect(
      withTenant(t.org.id, () => changeLogin(t.userId, { current: PW, email: taken, username: "" }, meta)),
    ).rejects.toThrow(/déjà utilisée/);
  });

  it("deux comptes qui prennent la même adresse en même temps : un seul l'obtient, l'autre a un message clair", async () => {
    const pair = await Promise.all([makeTenant("Course"), makeTenant("Vitesse")]);
    const r = await Promise.allSettled(
      pair.map((t) => changeLogin(t.userId, { current: PW, email: "convoitee@test.local", username: "" }, meta)),
    );
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const lost = r.find((x) => x.status === "rejected")!;
    expect(String(lost.reason.message)).toMatch(/déjà/);
  });
});

describe("Nom affiché", () => {
  it("se change et se journalise ; refusé s'il est vide, trop long ou s'il vient de la fiche salarié", async () => {
    const t = await makeTenant("Ancien");
    await renameAccount(t.userId, { name: "  Zoé   d'Été " }, meta);
    expect((await userRow(t.userId)).displayName).toBe("Zoé d'Été");
    for (const name of ["", "a", "1234", "x".repeat(81), "Zoé d'Été"])
      await expect(renameAccount(t.userId, { name }, meta)).rejects.toThrow();
    const logs = await db.select().from(schema.auditLog).where(eq(schema.auditLog.organizationId, t.org.id));
    expect(logs.map((l) => l.action)).toContain("account.renamed");
    // Un émoji composé reste entier ; un signe qui retourne le texte est toujours retiré (C11-136).
    await renameAccount(t.userId, { name: "Zoé \u{1f469}\u200d\u{1f373}\u202e" }, meta);
    expect((await userRow(t.userId)).displayName).toBe("Zoé \u{1f469}\u200d\u{1f373}");
  });
});

describe("Mes données", () => {
  it("rend les données du compte et rien d'un autre compte ni aucun secret", async () => {
    const t = await makeTenant("Export"),
      other = await makeTenant("Secret");
    await sessionOf(t, IPHONE);
    const { head, rows } = await withTenant(t.org.id, () => exportMyAccount(t.userId, meta));
    expect(head).toHaveLength(4);
    expect(rows.every((r) => r.length === head.length)).toBe(true);
    const text = JSON.stringify(rows);
    expect(text).toContain((await userRow(t.userId)).email);
    expect(text).toContain("Propriétaire");
    expect(text).toContain("iPhone");
    expect(text).not.toContain((await userRow(other.userId)).email);
    expect(text).not.toContain((await userRow(t.userId)).passwordHash);
  });

  it("dit les pages sensibles ouvertes et les fichiers téléchargés, sans nommer un collègue (C18-079)", async () => {
    const t = await makeTenant("Consultations"),
      other = await makeTenant("Ailleurs");
    const vue = (x: typeof t, area: string) => ({
      organizationId: x.org.id,
      userId: x.userId,
      area,
      path: "/equipe/fiche-collegue",
    });
    await db
      .insert(schema.sensitiveViews)
      .values([vue(t, "team.sensitive"), vue(t, "droit.retire"), vue(other, "bank.view")]);
    await db.insert(schema.fileDownloads).values({
      organizationId: t.org.id,
      userId: t.userId,
      source: "business_document",
      fileName: "Contrat - Collègue Fictive.pdf",
      disposition: "attachment",
      ip: "203.0.113.9",
    });
    const { rows } = await withTenant(t.org.id, () => exportMyAccount(t.userId, meta));
    const de = (rubrique: string) => rows.filter((r) => r[0] === rubrique).map((r) => r.slice(1, 3));
    expect(de("Page sensible ouverte").sort()).toEqual([
      ["Page confidentielle", t.org.name],
      ["Salaires et données RH sensibles", t.org.name],
    ]);
    expect(de("Fichier téléchargé")).toEqual([[t.org.name, "203.0.113.9"]]);
    expect(JSON.stringify(rows)).not.toMatch(/ollègue|collegue|Banque/);
  });

  it("rend au salarié son travail, sans horaire non publié, note interne, collègue ni numéro complet", async () => {
    const t = await makeTenant("Travail");
    const co = await createCompany(t.ctx, { legalName: "Société fictive" });
    const { id: establishmentId } = await createEstablishment(t.ctx, { companyId: co.id, name: "Restaurant fictif" });
    const input = (firstName: string) => ({
      establishmentId,
      team: "Salle",
      firstName,
      birthName: "Copie",
      lastName: "Copie",
      phone: "0600000001",
    });
    const me = await createEmployee(t.ctx, input("Ines"));
    const other = await createEmployee(t.ctx, input("Collegue"));
    const base = { organizationId: t.org.id, createdBy: t.userId };
    await db
      .update(schema.employees)
      .set({ userId: t.userId, notes: "Note interne", ibanEnc: seal("FR7630006000011234567890189") })
      .where(eq(schema.employees.id, me.id));
    await db.insert(schema.employeeContracts).values({
      ...base,
      employeeId: me.id,
      kind: "cdi",
      startDate: "2026-01-05",
      position: "Serveur",
      weeklyHours: "39.00",
    });
    await db.insert(schema.planningWeeks).values([
      {
        organizationId: t.org.id,
        establishmentId,
        weekStart: "2026-11-02",
        publishedAt: new Date(),
      },
      { organizationId: t.org.id, establishmentId, weekStart: "2026-11-09" },
    ]);
    const shift = (employeeId: string, date: string, startTime: string) => ({
      ...base,
      establishmentId,
      employeeId,
      team: "Salle",
      date,
      startTime,
      endTime: "15:00",
    });
    await db
      .insert(schema.shifts)
      // Dimanche 8 : encore la semaine publiée. Lundi 9 : pas publiée.
      .values([
        shift(me.id, "2026-11-08", "10:01"),
        shift(me.id, "2026-11-09", "10:02"),
        shift(other.id, "2026-11-03", "10:03"),
      ]);
    const punch = (employeeId: string, at: string) => ({
      ...base,
      establishmentId,
      employeeId,
      kind: "in",
      at: new Date(at),
      day: "2026-11-03",
      source: "borne",
    });
    await db
      .insert(schema.clockEvents)
      .values([punch(me.id, "2026-11-03T09:07:00Z"), punch(other.id, "2026-11-03T09:08:00Z")]);
    const { rows } = await withTenant(t.org.id, () => exportMyAccount(t.userId, meta));
    const text = JSON.stringify(rows);
    expect(rows.every((r) => r.length === 4)).toBe(true);
    expect(rows).toContainEqual(["Ma fiche", "Prénom et nom", "Ines Copie", null]);
    expect(rows).toContainEqual(["Ma fiche", "E-mail", "Donnée manquante", null]);
    expect(rows).toContainEqual(["Mon contrat", "CDI, Serveur", "39 h par semaine", "depuis le 05/01/2026"]);
    expect(rows.filter((r) => r[0] === "Mon horaire publié").map((r) => [r[1], r[3]])).toEqual([
      ["10:01 à 15:00", "08/11/2026"],
    ]);
    expect(rows.filter((r) => r[0] === "Mon pointage").map((r) => r.slice(1))).toEqual([
      ["Arrivée", "Borne", "03/11/2026 10:07"],
    ]);
    expect(text).toContain("0189");
    expect(text).not.toMatch(/Note interne|Collegue|FR76/);
    // Un compte sans fiche salarié n'a aucune de ces rubriques.
    const seul = await makeTenant("Sans fiche");
    const sans = await withTenant(seul.org.id, () => exportMyAccount(seul.userId, meta));
    expect(sans.rows.some((r) => /^M(a|on) /.test(r[0]!))).toBe(false);
  });

  it("parle comme les pages : sujets, canaux, restaurant et avis en français, aucun code (C18-069)", async () => {
    const t = await makeTenant("Lisible");
    const pref = (category: string, channel: "in_app" | "email" | "push", enabled: boolean) =>
      db
        .insert(schema.notificationPreferences)
        .values({ organizationId: t.org.id, userId: t.userId, category, channel, enabled });
    await pref("hausses_prix", "email", true);
    await pref("planning", "in_app", false);
    await pref("nuit", "push", false);
    await pref("sujet_disparu", "push", true);
    await db.insert(schema.feedbackPulses).values([
      {
        organizationId: t.org.id,
        userId: t.userId,
        module: "finance",
        answer: "oui",
        comment: "Clair",
        appVersion: "1",
      },
      { organizationId: t.org.id, userId: t.userId, module: "module_disparu", answer: "non", appVersion: "1" },
    ]);
    const { rows } = await withTenant(t.org.id, () => exportMyAccount(t.userId, meta));
    const de = (rubrique: string) =>
      rows
        .filter((r) => r[0] === rubrique)
        .map((r) => [r[1], r[2]])
        .sort();
    expect(de("Choix de notification")).toEqual([
      ["Hausses de prix, e-mail", `Oui (${t.org.name})`],
      ["La nuit, seulement les urgences", `Non (${t.org.name})`],
      ["Planning, dans ALTAIR", `Non (${t.org.name})`],
      ["Sujet retiré, téléphone / ordinateur", `Oui (${t.org.name})`],
    ]);
    expect(de("Avis sur ALTAIR")).toEqual([
      ["Module retiré", "Non"],
      ["Résultat", "Oui : Clair"],
    ]);
  });

  it("reprend ce que la personne a écrit à l'équipe ALTAIR, pas les réponses ni les demandes des autres (C18-061)", async () => {
    const t = await makeTenant("Demande"),
      other = await makeTenant("Collegue");
    const ask = async (authorId: string, number: number, title: string) =>
      (
        await db
          .insert(schema.feedbackItems)
          .values({
            organizationId: t.org.id,
            number,
            kind: "idee",
            title,
            body: `Texte de ${title}`,
            appVersion: "1",
            authorRole: "owner",
            authorId,
          })
          .returning()
      )[0]!.id;
    const mine = await ask(t.userId, 1, "Mon idée");
    await ask(other.userId, 2, "Idée voisine");
    const say = (userId: string, kind: string, body: string) =>
      db.insert(schema.feedbackComments).values({ organizationId: t.org.id, feedbackId: mine, userId, kind, body });
    await say(t.userId, "commentaire", "Ma précision");
    await say(other.userId, "reponse", "Réponse reçue");
    const { rows } = await withTenant(t.org.id, () => exportMyAccount(t.userId, meta));
    expect(rows).toContainEqual(["Demande à ALTAIR", "Mon idée", "Texte de Mon idée", expect.any(String)]);
    expect(rows).toContainEqual(["Message sur une demande", "Mon idée", "Ma précision", expect.any(String)]);
    const text = JSON.stringify(rows);
    expect(text).not.toContain("Idée voisine");
    expect(text).not.toContain("Réponse reçue");
  });
});

describe("Supprimer mon compte", () => {
  it("refuse sans le mot de confirmation, sans le bon mot de passe, au propriétaire et à l'équipe ALTAIR", async () => {
    const owner = await makeTenant("Patronne"),
      staff = await makeTenant("Equipe", "manager");
    await expect(deleteMyAccount(staff.userId, { password: PW, confirm: "oui" }, meta)).rejects.toThrow(/SUPPRIMER/);
    await expect(deleteMyAccount(staff.userId, { password: "faux", confirm: "SUPPRIMER" }, meta)).rejects.toThrow(
      /actuel incorrect/,
    );
    await expect(deleteMyAccount(owner.userId, { password: PW, confirm: "SUPPRIMER" }, meta)).rejects.toThrow(
      /propriétaire/,
    );
    await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, staff.userId));
    await expect(deleteMyAccount(staff.userId, { password: PW, confirm: "SUPPRIMER" }, meta)).rejects.toThrow(
      /équipe ALTAIR/,
    );
    expect((await userRow(staff.userId)).disabledAt).toBeNull();
  });

  it("e-mail changé puis compte supprimé : l'ancienne adresse ne reste nulle part (C18-076, C18-077)", async () => {
    const boss = await makeTenant("Restaurant adresse"),
      staff = await makeTenant("Mobile", "manager");
    const ancienne = (await userRow(staff.userId)).email,
      nouvelle = "nouvelle-adresse@exemple.test";
    await db.insert(schema.memberships).values({ userId: staff.userId, organizationId: boss.org.id, role: "manager" });
    await db.insert(schema.emailOutbox).values(
      (["invitation", "mot_de_passe_plateforme", "document_travail"] as const).map((kind) => ({
        organizationId: boss.org.id,
        kind,
        toEmail: ancienne,
        subject: "Lien",
        text: "Bonjour",
      })),
    );
    await changeLogin(staff.userId, { current: PW, email: nouvelle, username: "mobile.fictif" }, meta);
    const restants = async () =>
      (await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.toEmail, ancienne))).map((m) => m.kind);
    // L'alerte de sécurité part bien à l'ancienne adresse, celle du vrai titulaire.
    expect((await restants()).sort()).toEqual(["compte_email", "document_travail"]);
    const journal = async () =>
      JSON.stringify(await db.select().from(schema.auditLog).where(eq(schema.auditLog.userId, staff.userId)));
    expect(await journal()).toContain("account.login_changed");
    await deleteMyAccount(staff.userId, { password: PW, confirm: "SUPPRIMER" }, meta);
    expect(await restants()).toEqual(["document_travail"]);
    for (const trace of [ancienne, nouvelle, "mobile.fictif"]) expect(await journal()).not.toContain(trace);
  });

  it("retire l'accès partout, efface l'identifiant, garde le nom sur les relevés et prévient le propriétaire", async () => {
    const boss = await makeTenant("Restaurant"),
      second = await makeTenant("Deuxieme"),
      staff = await makeTenant("Partante", "manager");
    const email = (await userRow(staff.userId)).email;
    for (const o of [boss, second])
      await db.insert(schema.memberships).values({ userId: staff.userId, organizationId: o.org.id, role: "manager" });
    // C18-059 : l'e-mail d'alerte envoyé à cette personne part avec son compte, celui d'une collègue reste.
    const alertMail = async (o: typeof boss, userId: string, toEmail: string) => {
      const [m] = await db
        .insert(schema.emailOutbox)
        .values({ organizationId: o.org.id, kind: "notification", toEmail, subject: "Alerte", text: "Texte" })
        .returning();
      await db.insert(schema.notificationDeliveries).values({
        organizationId: o.org.id,
        userId,
        category: "hygiene",
        channel: "email",
        status: "envoye",
        title: "Alerte",
        emailOutboxId: m!.id,
      });
    };
    await alertMail(boss, staff.userId, email);
    await alertMail(second, staff.userId, email);
    await alertMail(boss, boss.userId, "collegue@exemple.test");
    // C18-067 : ses liens de connexion partent aussi, même en attente ; un document de travail reste à l'employeur.
    await db.insert(schema.emailOutbox).values(
      (["invitation", "app_install", "mot_de_passe_plateforme", "document_travail"] as const).flatMap((kind) =>
        [email.toUpperCase(), "collegue2@exemple.test"].map((toEmail) => ({
          organizationId: boss.org.id,
          kind,
          toEmail,
          subject: "Lien",
          text: "Bonjour Partante",
        })),
      ),
    );
    await sessionOf(staff, IPHONE);
    await withTenant(boss.org.id, () => deleteMyAccount(staff.userId, { password: PW, confirm: " supprimer " }, meta));
    const u = await userRow(staff.userId);
    expect(u.displayName).toBe("Partante");
    expect(u.email).toMatch(/@altair\.invalid$/);
    expect(u.disabledAt).not.toBeNull();
    expect(await db.select().from(schema.memberships).where(eq(schema.memberships.userId, staff.userId))).toEqual([]);
    expect(await db.select().from(schema.sessions).where(eq(schema.sessions.userId, staff.userId))).toEqual([]);
    const OB = schema.emailOutbox;
    expect(await db.select().from(OB).where(eq(OB.toEmail, email))).toEqual([]);
    expect(await db.select().from(OB).where(eq(OB.toEmail, "collegue@exemple.test"))).toHaveLength(1);
    const siens = await db.select().from(OB).where(eq(OB.toEmail, email.toUpperCase()));
    expect(siens.map((m) => m.kind)).toEqual(["document_travail"]);
    expect(await db.select().from(OB).where(eq(OB.toEmail, "collegue2@exemple.test"))).toHaveLength(4);
    expect((await login(email, PW, meta)).ok).toBe(false);
    for (const o of [boss, second]) {
      expect((await alerts(o.userId))[0]!.title).toBe("Partante a supprimé son compte ALTAIR");
      const logs = await db.select().from(schema.auditLog).where(eq(schema.auditLog.organizationId, o.org.id));
      expect(logs.map((l) => l.action)).toContain("account.deleted");
    }
    // L'adresse redevient libre : la personne peut être réinvitée.
    await changeLogin(second.userId, { current: PW, email, username: "" }, meta);
  });
});

it("accès retiré partout : la personne copie encore ses données et supprime son compte, avec une trace (C18-047)", async () => {
  const staff = await makeTenant("Ancienne", "manager");
  await db.delete(schema.memberships).where(eq(schema.memberships.userId, staff.userId));
  expect((await accountOverview(staff.userId)).deletion).toBe("possible");
  expect((await exportMyAccount(staff.userId, meta)).rows[1]![1]).toBe("E-mail");
  await deleteMyAccount(staff.userId, { password: PW, confirm: "SUPPRIMER" }, meta);
  expect((await userRow(staff.userId)).email).toMatch(/@altair\.invalid$/);
  const logs = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, staff.userId));
  expect(logs.filter((l) => l.action === "account.deleted")).toMatchObject([{ organizationId: null }]);
});

it("un salarié : nom tenu par sa fiche, compte supprimé par lui, puis nouvel accès ouvert par l'employeur", async () => {
  const boss = await makeTenant("Employeur");
  const co = await createCompany(boss.ctx, { legalName: "Société fictive" });
  const { id: establishmentId } = await createEstablishment(boss.ctx, { companyId: co.id, name: "Restaurant fictif" });
  const { id: fiche } = await createEmployee(boss.ctx, {
    establishmentId,
    team: "Salle",
    firstName: "Lina",
    birthName: "Exemple",
    email: "lina@exemple.test",
    contract: {
      kind: "cdi",
      startDate: "2026-01-05",
      position: "Serveuse",
      weeklyHours: "35",
      hourlyRateGross: "13",
    },
  });
  const g = await grantEmployeeAccess(boss.ctx, fiche);
  const { userId } = await acceptInvite(g.token!, PW, meta);
  // C18-051 : la fiche garde l'ancienne adresse, la personne est prévenue que ses documents y partent encore.
  const change = (email: string) => changeLogin(userId, { current: PW, email, username: "" }, meta);
  expect(await change("lina.perso@exemple.test")).toMatchObject({ emailChanged: true, ficheAutreAdresse: true });
  expect(await change("lina@exemple.test")).toMatchObject({ emailChanged: true, ficheAutreAdresse: false });
  await db.insert(schema.aiConversations).values({ organizationId: boss.org.id, userId, title: "Conversation vide" });
  const [conv] = await db
    .insert(schema.aiConversations)
    .values({ organizationId: boss.org.id, userId, title: "Ma question" })
    .returning();
  const message = (role: string, content: string, at: string) => ({
    organizationId: boss.org.id,
    conversationId: conv!.id,
    role,
    content,
    createdAt: new Date(at),
  });
  await db
    .insert(schema.aiMessages)
    .values([
      message("user", "r".repeat(40_000), "2026-12-25T10:01:00Z"),
      message("user", "Quand suis-je en congé ?", "2026-12-25T10:00:00Z"),
    ]);
  expect((await accountOverview(userId)).employee).toBe(true);
  await expect(renameAccount(userId, { name: "Autre Nom" }, meta)).rejects.toThrow(/fiche salarié/);
  // Toute la conversation, dans l'ordre, sans dépasser ce qu'une cellule Excel accepte (C18-029).
  const copie = (await exportMyAccount(userId, meta)).rows.filter((r) => r[0] === "Conversation avec IA.LTAIR");
  expect(copie.map((r) => [r[1], r[2]?.slice(0, 32)])).toEqual(
    expect.arrayContaining([
      ["Conversation vide", undefined],
      ["Ma question", "Vous : Quand suis-je en congé ?"],
      ["Ma question", `Vous : ${"r".repeat(25)}`],
    ]),
  );
  expect(copie.findIndex((r) => r[2]?.startsWith("Vous : Quand"))).toBeLessThan(
    copie.findIndex((r) => r[2]?.startsWith("Vous : rrr")),
  );
  expect(Math.max(...copie.map((r) => r[2]?.length ?? 0))).toBeLessThan(32_767);

  await deleteMyAccount(userId, { password: PW, confirm: "SUPPRIMER" }, meta);
  expect(await db.select().from(schema.aiConversations).where(eq(schema.aiConversations.userId, userId))).toEqual([]);
  // La fiche garde son lien (fin de conservation) mais l'employeur voit « pas d'accès », sans l'adresse technique.
  const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, fiche));
  expect(e!.userId).toBe(userId);
  expect(await employeeAccess(boss.ctx, fiche)).toEqual({ linked: false, email: "lina@exemple.test" });
  const again = await grantEmployeeAccess(boss.ctx, fiche);
  const next = await acceptInvite(again.token!, NEW, meta);
  expect(next.userId).not.toBe(userId);
  expect((await login("lina@exemple.test", NEW, meta)).ok).toBe(true);
});

it("rien de tout cela pendant une assistance ALTAIR", async () => {
  const t = await makeTenant("Aidee", "manager");
  assistance.on = true;
  try {
    await expect(renameAccount(t.userId, { name: "Autre" }, meta)).rejects.toThrow(/assistance/);
    await expect(exportMyAccount(t.userId, meta)).rejects.toThrow(/assistance/);
    await expect(listDevices(t.userId, "x")).rejects.toThrow(/assistance/);
    await expect(disconnectDevices(t.userId, "x", null, meta)).rejects.toThrow(/assistance/);
    await expect(deleteMyAccount(t.userId, { password: PW, confirm: "SUPPRIMER" }, meta)).rejects.toThrow(/assistance/);
  } finally {
    assistance.on = false;
  }
});

it("C18-039 : en assistance, identifiant et mot de passe restent à la personne, sans user ses essais", async () => {
  const t = await makeTenant("AssistMdp");
  const before = await userRow(t.userId);
  assistance.on = true;
  try {
    // Autant de refus que d'essais permis : ALTAIR ne peut pas bloquer le client.
    for (let i = 0; i <= PASSWORD_CHECK_MAX; i++)
      await expect(
        changePassword(t.userId, { current: "Mauvais-Essai-1", next: NEW, keepSessionId: "x" }, meta),
      ).rejects.toThrow("assistance");
    await expect(
      changeLogin(t.userId, { current: PW, email: "pris@exemple.test", username: "" }, meta),
    ).rejects.toThrow("assistance");
    await expect(confirmOwnPassword(t.userId, PW)).rejects.toThrow("assistance");
  } finally {
    assistance.on = false;
  }
  const after = await userRow(t.userId);
  expect([after.passwordHash, after.email]).toEqual([before.passwordHash, before.email]);
  await expect(
    changePassword(t.userId, { current: "Mauvais-Essai-1", next: NEW, keepSessionId: "x" }, meta),
  ).rejects.toThrow("Mot de passe actuel incorrect");
});

it("copie des données : année écrite, gestes de l'équipe ALTAIR signalés, coupure annoncée (C18-040 à C18-042)", async () => {
  const t = await makeTenant("GrosseCopie");
  const geste = { organizationId: t.org.id, userId: t.userId, entityType: "x", ip: "198.51.100.7" };
  await db.insert(schema.auditLog).values([
    { ...geste, action: "account.renamed", source: "assistance", createdAt: new Date("2024-03-05T09:30:00Z") },
    { ...geste, action: "account.renamed", source: "web", createdAt: new Date("2024-03-05T09:31:00Z") },
  ]);
  const journal = (await exportMyAccount(t.userId, meta)).rows.filter((r) => r[3]?.startsWith("05/03/2024"));
  expect(journal.map((r) => [/fait par l'équipe ALTAIR/.test(r[1]!), r[2]])).toEqual([
    [false, "198.51.100.7"],
    [true, null],
  ]);

  const [conv] = await db
    .insert(schema.aiConversations)
    .values({ organizationId: t.org.id, userId: t.userId, title: "Longue" })
    .returning();
  await db.execute(sql`insert into ai_messages (organization_id, conversation_id, role, content)
    select ${t.org.id}, ${conv!.id}, 'user', 'm' || g from generate_series(1, 20001) g`);
  const copie = (await exportMyAccount(t.userId, meta)).rows.filter((r) => r[0] === "Conversation avec IA.LTAIR");
  expect(copie).toHaveLength(20_001);
  expect(copie.at(-1)![1]).toMatch(/Seuls les 20.000 messages les plus récents sont repris/);
});
