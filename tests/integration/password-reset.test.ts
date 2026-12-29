import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { requestMeta, setDeviceCookie } from "@/lib/auth/session";
import { MAX_FAILED_LOGINS, THROTTLE_MAX_FAILURES, login } from "@/lib/services/core/auth";
import { acceptInvite, inviteInfo } from "@/lib/services/team/employee-invitations";
import { inviteMember, memberResetLink } from "@/lib/services/account/members-invitations";
import { listMembers } from "@/lib/services/account/members";
import { reconnaitreSiReseauBloque } from "@/lib/web/retenir-appareil";
import {
  MotDePasseDejaBon,
  PLATFORM_RESET_MAX_PER_ORG_HOUR,
  RESET_MAX_PER_BLOCKED_IP_HOUR,
  completePasswordReset,
  requestPasswordReset,
  resetInfo,
} from "@/lib/services/account/password-reset";
import { sendAccountResetLink } from "@/lib/services/platform/platform-accounts";
import { PLATFORM_RESET_KIND } from "@/lib/services/core/mail";
import { canResend, deliverOutbox, recentMails, scrubExpiredLinks } from "@/lib/services/core/mail-envoi";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("@/lib/auth/session", () => ({
  readDeviceToken: vi.fn(async () => null),
  requestMeta: vi.fn(),
  setDeviceCookie: vi.fn(),
}));
vi.mock("@/lib/web/mail-after", () => ({ deliverAfterResponse: vi.fn() }));

let A: Awaited<ReturnType<typeof makeTenant>>;
const META = { ip: "203.0.113.50", userAgent: "vitest" };
const PW = "UnTresBonMotDePasse-42";
const lastToken = async (to: string) => {
  const [m] = await db
    .select()
    .from(schema.emailOutbox)
    .where(eq(schema.emailOutbox.toEmail, to))
    .orderBy(desc(schema.emailOutbox.createdAt))
    .limit(1);
  return /reinitialiser#jeton=([\w-]+)/.exec(m?.text ?? "")?.[1] ?? null;
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Reset");
  const r = await inviteMember(A.ctx, {
    name: "Gérant Oublieux",
    email: "oubli@test.local",
    role: "manager",
    allEstablishments: true,
  });
  await acceptInvite(r.token!, PW, META);
});
afterAll(async () => {
  await pool.end();
});

describe("mot de passe oublié", () => {
  it("sans boîte d'envoi : rien n'est envoyé, réponse identique ; compte inconnu non révélé", async () => {
    expect(await requestPasswordReset("oubli@test.local", META)).toEqual({ ok: true, sent: false });
    expect(await requestPasswordReset("inconnu@test.local", META)).toEqual({ ok: true, sent: false });
  });

  it("e-mail avec lien d'une heure, nouveau mot de passe, sessions fermées, lien à usage unique", async () => {
    await db.insert(schema.integrationConnections).values({
      organizationId: A.ctx.organizationId,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "resto.test@example.com", senderName: "Le Bistrot", appUrl: "https://altair.example" },
    });
    const before = await login("oubli@test.local", PW, META);
    expect(before.ok).toBe(true);
    const r = await requestPasswordReset("  OUBLI@test.local ", META);
    expect(r).toMatchObject({ ok: true, sent: true, organizationId: A.ctx.organizationId });
    const token = (await lastToken("oubli@test.local"))!;
    expect(token).toBeTruthy();
    expect(await resetInfo(token)).toEqual({ name: "Gérant Oublieux", email: "oubli@test.local" });
    expect(await inviteInfo(token)).toBeNull();
    await expect(acceptInvite(token, PW, META)).rejects.toThrow(/plus valable/);
    await expect(completePasswordReset(token, "court", META)).rejects.toThrow(/12 caractères/);
    // C18-065 : l'ancien mot de passe n'est pas repris, et le lien sert encore.
    await expect(completePasswordReset(token, PW, META)).rejects.toThrow(/déjà votre mot de passe actuel/);
    await completePasswordReset(token, "NouveauMotDePasse-2026", META);
    await expect(completePasswordReset(token, "NouveauMotDePasse-2026", META)).rejects.toThrow(/plus valable/);
    const u = (await db.select().from(schema.users).where(eq(schema.users.email, "oubli@test.local")))[0]!;
    expect(await db.select().from(schema.sessions).where(eq(schema.sessions.userId, u.id))).toHaveLength(0);
    expect((await login("oubli@test.local", PW, META)).ok).toBe(false);
    expect((await login("oubli@test.local", "NouveauMotDePasse-2026", META)).ok).toBe(true);
  });

  it("par nom d'utilisateur : même lien, envoyé à l'e-mail du compte ; jamais à un compte de tablette (C18-075)", async () => {
    const r = await inviteMember(A.ctx, {
      name: "Identifiant",
      email: "par-identifiant@test.local",
      role: "manager",
      allEstablishments: true,
    });
    await acceptInvite(r.token!, PW, META);
    const poser = (v: { username: string; email?: string }, email: string) =>
      db.update(schema.users).set(v).where(eq(schema.users.email, email));
    await poser({ username: "Chef.Salle" }, "par-identifiant@test.local");
    expect(await requestPasswordReset("chef.inconnu", META)).toEqual({ ok: true, sent: false });
    expect((await requestPasswordReset(" chef.SALLE ", META)).sent).toBe(true);
    expect(await resetInfo((await lastToken("par-identifiant@test.local"))!)).toMatchObject({
      email: "par-identifiant@test.local",
    });
    const tablette = "t1@tablettes.altair.invalid";
    await poser({ username: "Chef.Salle", email: tablette }, "par-identifiant@test.local");
    expect(await requestPasswordReset("chef.salle", META)).toEqual({ ok: true, sent: false });
    expect(await lastToken(tablette)).toBeNull();
  });

  it("au plus 3 demandes par heure ; la demande suivante annule le lien précédent", async () => {
    await requestPasswordReset("oubli@test.local", META);
    const t1 = (await lastToken("oubli@test.local"))!;
    await requestPasswordReset("oubli@test.local", META);
    const t2 = (await lastToken("oubli@test.local"))!;
    expect(await resetInfo(t1)).toBeNull();
    expect(await resetInfo(t2)).not.toBeNull();
    expect((await requestPasswordReset("oubli@test.local", META)).sent).toBe(false);
  });

  it("limite tenue quand les demandes arrivent ensemble, un seul lien valable (C13-128)", async () => {
    const r = await inviteMember(A.ctx, {
      name: "Rafale",
      email: "rafale@test.local",
      role: "manager",
      allEstablishments: true,
    });
    await acceptInvite(r.token!, PW, META);
    const essais = await Promise.all(Array.from({ length: 8 }, () => requestPasswordReset("rafale@test.local", META)));
    expect(essais.filter((x) => x.sent)).toHaveLength(3);
    const m = (await listMembers(A.ctx)).find((x) => x.email === "rafale@test.local")!;
    // Deux administrateurs au même instant : un seul des deux liens ouvre le compte.
    const liens = await Promise.all([memberResetLink(A.ctx, m.id), memberResetLink(A.ctx, m.id)]);
    const valables = (await Promise.all(liens.map((l) => resetInfo(l.token)))).filter(Boolean);
    expect(valables).toHaveLength(1);
  });

  it("le lien ne sert pas à deviner le mot de passe en cours : cinq essais, puis il attend sans être perdu (C18-065)", async () => {
    const m = (await listMembers(A.ctx)).find((x) => x.email === "rafale@test.local")!;
    const { token } = await memberResetLink(A.ctx, m.id);
    const essai = (mdp: string) =>
      completePasswordReset(token, mdp, META).then(
        () => "changé",
        (e: Error) => e.message,
      );
    // Envois simultanés : la limite tient aussi.
    const r = await Promise.all(Array.from({ length: 8 }, () => essai(PW)));
    expect(r.filter((x) => /déjà votre mot de passe/.test(x)).length).toBeLessThanOrEqual(5);
    expect(r.every((x) => /déjà votre mot de passe|Trop d'essais/.test(x))).toBe(true);
    expect(await essai("MarmiteApresOrage-42")).toMatch(/Trop d'essais.*ce lien sert encore/);
    expect((await login("rafale@test.local", PW, META)).ok).toBe(true);
    expect(await resetInfo(token)).not.toBeNull();
    const T = schema.authThrottle;
    await db
      .update(T)
      .set({ createdAt: sql`now() - interval '16 minutes'` })
      .where(eq(T.kind, "account_password"));
    expect(await essai("MarmiteApresOrage-42")).toBe("changé");
    // Le nouveau mot de passe remet le compteur à zéro.
    expect(await db.select().from(T).where(eq(T.kind, "account_password"))).toEqual([]);
  });

  it("lien ouvert avec le bon mot de passe : la connexion refusée par les essais d'avant s'ouvre (C14-280)", async () => {
    const wifi = { ip: "198.51.100.90", userAgent: null };
    const mdp = "MarmiteApresOrage-42";
    for (let i = 0; i < MAX_FAILED_LOGINS; i++) await login("rafale@test.local", "mauvais", wifi);
    expect(await login("rafale@test.local", mdp, wifi)).toMatchObject({ ok: false, reason: "locked" });
    const m = (await listMembers(A.ctx)).find((x) => x.email === "rafale@test.local")!;
    const { token } = await memberResetLink(A.ctx, m.id);
    await expect(completePasswordReset(token, mdp, wifi)).rejects.toBeInstanceOf(MotDePasseDejaBon);
    expect((await login("rafale@test.local", mdp, wifi)).ok).toBe(true);
  });

  it("Wi-Fi bloqué par les essais des autres : l'appareil du nouveau mot de passe est reconnu et passe (C14-280)", async () => {
    const wifi = { ip: "198.51.100.91", userAgent: null };
    vi.mocked(requestMeta).mockResolvedValue(wifi);
    vi.mocked(setDeviceCookie).mockClear();
    const mdp = "MarmiteApresOrage-42";
    const m = (await listMembers(A.ctx)).find((x) => x.email === "rafale@test.local")!;
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, m.email));
    // Connexion libre : rien n'est retenu.
    await reconnaitreSiReseauBloque(u!.id);
    expect(setDeviceCookie).not.toHaveBeenCalled();
    for (let i = 0; i < THROTTLE_MAX_FAILURES; i++) await login(`collegue${i}@test.local`, "mauvais", wifi);
    expect(await login(m.email, mdp, wifi)).toMatchObject({ ok: false, reason: "throttled" });
    await reconnaitreSiReseauBloque(u!.id);
    const deviceToken = vi.mocked(setDeviceCookie).mock.calls[0]![0];
    expect((await login(m.email, mdp, { ...wifi, deviceToken })).ok).toBe(true);
  });

  it("lien donné par l'administrateur pour un membre déjà connecté", async () => {
    const m = (await listMembers(A.ctx)).find((x) => x.email === "oubli@test.local")!;
    const r = await memberResetLink(A.ctx, m.id);
    expect(r.expiresAt.getTime() - Date.now()).toBeGreaterThan(23 * 3_600_000);
    await completePasswordReset(r.token, "EncoreUnAutre-2026", META);
    expect((await login("oubli@test.local", "EncoreUnAutre-2026", META)).ok).toBe(true);
    const self = (await listMembers(A.ctx)).find((x) => x.self)!;
    await expect(memberResetLink(A.ctx, self.id)).rejects.toThrow(/propre accès/);
    await expect(memberResetLink({ ...A.ctx, role: "manager" }, m.id)).rejects.toThrow();
    const n = await inviteMember(A.ctx, {
      name: "Jamais",
      email: "jamais@test.local",
      role: "viewer",
      allEstablishments: true,
    });
    expect(n.token).toBeTruthy();
    const j = (await listMembers(A.ctx)).find((x) => x.email === "jamais@test.local")!;
    await expect(memberResetLink(A.ctx, j.id)).rejects.toThrow(/jamais connectée/);
  });
});

describe("mot de passe oublié par la boîte de la plateforme (restaurant inscrit en ligne sans Gmail)", () => {
  const M = { ip: "203.0.113.60", userAgent: "vitest" };
  let T: Awaited<ReturnType<typeof makeTenant>>;
  let S: Awaited<ReturnType<typeof makeTenant>>;
  let ownerEmail = "";
  const platformRows = async () =>
    db
      .select()
      .from(schema.emailOutbox)
      .where(eq(schema.emailOutbox.kind, PLATFORM_RESET_KIND))
      .orderBy(desc(schema.emailOutbox.createdAt));

  beforeAll(async () => {
    T = await makeTenant("TEST");
    await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, T.org.id));
    await db.insert(schema.integrationConnections).values({
      organizationId: T.org.id,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: {
        address: "altair.exploitant@example.com",
        senderName: "ALTAIR",
        appUrl: "https://altair.example",
      },
    });
    await db
      .insert(schema.platformSettings)
      .values({ id: 1, mailOrganizationId: T.org.id })
      .onConflictDoUpdate({ target: schema.platformSettings.id, set: { mailOrganizationId: T.org.id } });
    S = await makeTenant("Inscrit");
    await db
      .update(schema.organizations)
      .set({ createdVia: "inscription" })
      .where(eq(schema.organizations.id, S.org.id));
    ownerEmail = (
      await db.select({ e: schema.users.email }).from(schema.users).where(eq(schema.users.id, S.userId))
    )[0]!.e;
    // Adresse confirmée par le lien d'inscription (comme confirmSignupEmail).
    await db.insert(schema.auditLog).values({
      organizationId: S.org.id,
      userId: S.userId,
      action: "auth.email_verified",
      entityType: "user",
      entityId: S.userId,
    });
  });

  it("lien envoyé par la boîte de l'organisation de test, effacé de la file après l'envoi, visible sans le lien dans ses e-mails", async () => {
    const r = await requestPasswordReset(ownerEmail, M);
    expect(r).toMatchObject({ ok: true, sent: true, organizationId: T.org.id });
    const [row] = await platformRows();
    expect(row).toMatchObject({ organizationId: T.org.id, toEmail: ownerEmail, status: "en_attente" });
    const token = /reinitialiser#jeton=([\w-]+)/.exec(row!.text)?.[1];
    expect(token).toBeTruthy();
    // Aucun nom de compte (texte choisi par un restaurant) dans un e-mail de la plateforme.
    expect(row!.text.startsWith("Bonjour,\n")).toBe(true);
    // Le lien est rattaché au restaurant, pas à l'organisation de test.
    const [inv] = await db
      .select()
      .from(schema.accountInvites)
      .where(eq(schema.accountInvites.userId, S.userId))
      .orderBy(desc(schema.accountInvites.createdAt))
      .limit(1);
    expect(inv).toMatchObject({ organizationId: S.org.id, purpose: "reset" });
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "auth.reset_request"))
      .orderBy(desc(schema.auditLog.createdAt))
      .limit(1);
    expect(audit).toMatchObject({
      organizationId: S.org.id,
      after: { emailed: true, via: "plateforme", mailOrganizationId: T.org.id },
    });

    expect((await deliverOutbox(T.org.id)).sent).toBeGreaterThanOrEqual(1);
    const [after] = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.id, row!.id));
    expect(after).toMatchObject({ status: "envoye", text: "(lien masqué après envoi)" });
    expect(after!.text).not.toContain(token!);
    // Équipe › E-mails de l'organisation de test : destinataire et objet seulement.
    const list = await recentMails(T.ctx);
    const shown = list.find((x) => x.id === row!.id)!;
    expect(shown).toMatchObject({
      to: ownerEmail,
      kind: PLATFORM_RESET_KIND,
      subject: "ALTAIR : choisir un nouveau mot de passe",
    });
    expect(Object.keys(shown)).not.toContain("text");

    await completePasswordReset(token!, "MotDePasseRetrouve-2026", M);
    expect((await login(ownerEmail, "MotDePasseRetrouve-2026", M)).ok).toBe(true);
  });

  it("gérant de deux sociétés sans en posséder une : la boîte d'ALTAIR envoie le lien, un restaurant suspendu passe en dernier (C14-281, C14-282)", async () => {
    const B2 = await makeTenant("Deuxième");
    const admin = await makeTenant("ALTAIR");
    await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, admin.userId));
    const email = "deux.societes@ailleurs.example";
    const r = await inviteMember(S.ctx, { name: "Gérant Deux", email, role: "manager", allEstablishments: true });
    await acceptInvite(r.token!, PW, M);
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
    await db
      .insert(schema.memberships)
      .values({ userId: u!.id, organizationId: B2.org.id, role: "manager", viaGroup: true });
    // Son premier restaurant a sa propre boîte : jamais utilisée pour un compte qui ouvre aussi l'autre.
    await db.insert(schema.integrationConnections).values({
      organizationId: S.org.id,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "s@example.com", senderName: "Inscrit", appUrl: "https://altair.example" },
    });
    const suspendre = (suspendedAt: Date | null, ids: string[]) =>
      db.update(schema.organizations).set({ suspendedAt }).where(inArray(schema.organizations.id, ids));
    try {
      expect(await requestPasswordReset(email, M)).toMatchObject({ sent: true, organizationId: T.org.id });
      await suspendre(new Date(), [S.org.id]);
      expect(await requestPasswordReset(email, M)).toMatchObject({ sent: true, organizationId: T.org.id });
      const liens = await db
        .select()
        .from(schema.accountInvites)
        .where(eq(schema.accountInvites.userId, u!.id))
        .orderBy(schema.accountInvites.createdAt);
      expect(liens.filter((l) => l.purpose === "reset").map((l) => l.organizationId)).toEqual([S.org.id, B2.org.id]);
      // L'administration dit pourquoi rien ne part (C14-283).
      const envoyer = (id: string) => sendAccountResetLink(admin.userId, id, M);
      expect(await envoyer(u!.id)).toMatchObject({ sent: true });
      expect(await envoyer(u!.id)).toEqual({ sent: false, pourquoi: "limite" });
      await suspendre(new Date(), [B2.org.id]);
      expect(await envoyer(u!.id)).toEqual({ sent: false, pourquoi: "suspendu" });
      await suspendre(null, [S.org.id, B2.org.id]);
      await db.delete(schema.integrationConnections).where(eq(schema.integrationConnections.organizationId, S.org.id));
      await inviteMember(S.ctx, {
        name: "Jamais Venu",
        email: "jamais.venu@ailleurs.example",
        role: "viewer",
        allEstablishments: true,
      });
      const [j] = await db.select().from(schema.users).where(eq(schema.users.email, "jamais.venu@ailleurs.example"));
      expect(await envoyer(j!.id)).toEqual({ sent: false, pourquoi: "jamais" });
    } finally {
      await suspendre(null, [S.org.id]);
      await db.delete(schema.integrationConnections).where(eq(schema.integrationConnections.organizationId, S.org.id));
    }
  });

  it("Wi-Fi bloqué par des essais ratés : le lien part encore, avec sa propre limite (C14-280)", async () => {
    const wifi = { ip: "198.51.100.95", userAgent: null };
    for (let i = 0; i < THROTTLE_MAX_FAILURES; i++) await login(`collegue${i}@test.local`, "mauvais", wifi);
    await db.delete(schema.accountInvites).where(eq(schema.accountInvites.userId, S.userId));
    expect(await requestPasswordReset(ownerEmail, wifi)).toMatchObject({ sent: true });
    for (let i = 1; i < RESET_MAX_PER_BLOCKED_IP_HOUR; i++) await requestPasswordReset(`inconnu${i}@test.local`, wifi);
    expect(await requestPasswordReset(ownerEmail, wifi)).toEqual({ ok: true, sent: false });
    await db.delete(schema.accountInvites).where(eq(schema.accountInvites.userId, S.userId));
  });

  it("refusé quand la boîte de la plateforme n'appartient pas à une organisation de test, ou quand l'adresse n'est pas confirmée", async () => {
    const before = (await platformRows()).length;
    await db.update(schema.organizations).set({ isTest: false }).where(eq(schema.organizations.id, T.org.id));
    expect(await requestPasswordReset(ownerEmail, M)).toEqual({ ok: true, sent: false });
    await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, T.org.id));
    await db.update(schema.users).set({ emailVerificationPending: true }).where(eq(schema.users.id, S.userId));
    expect(await requestPasswordReset(ownerEmail, M)).toEqual({ ok: true, sent: false });
    await db.update(schema.users).set({ emailVerificationPending: false }).where(eq(schema.users.id, S.userId));
    // Restaurant suspendu ou de démonstration : jamais par la boîte de la plateforme.
    await db.update(schema.organizations).set({ suspendedAt: new Date() }).where(eq(schema.organizations.id, S.org.id));
    expect(await requestPasswordReset(ownerEmail, M)).toEqual({ ok: true, sent: false });
    await db.update(schema.organizations).set({ suspendedAt: null }).where(eq(schema.organizations.id, S.org.id));
    expect((await platformRows()).length).toBe(before);
  });

  it("salarié ou membre créé par le restaurant (v0.376) : lien reçu dès que le compte a servi, sans aucun texte du restaurant", async () => {
    const r = await inviteMember(S.ctx, {
      name: "GAGNEZ 1000 EUR sur http://evil.example",
      email: "salarie@ailleurs.example",
      role: "manager",
      allEstablishments: true,
    });
    // Jamais utilisé (aucune connexion) : rien n'est envoyé par la boîte de la plateforme.
    expect(await requestPasswordReset("salarie@ailleurs.example", M)).toEqual({ ok: true, sent: false });
    await acceptInvite(r.token!, PW, M);
    await login("salarie@ailleurs.example", PW, M);
    const sent = await requestPasswordReset("salarie@ailleurs.example", M);
    expect(sent).toMatchObject({ ok: true, sent: true, organizationId: T.org.id });
    const [row] = await platformRows();
    expect(row).toMatchObject({ toEmail: "salarie@ailleurs.example" });
    expect(row!.text.startsWith("Bonjour,\n")).toBe(true);
    expect(row!.text).not.toContain("GAGNEZ");
    expect(row!.subject).not.toContain("GAGNEZ");
    // Organisation créée autrement que par l'inscription : le salarié est couvert aussi.
    await db.update(schema.organizations).set({ createdVia: null }).where(eq(schema.organizations.id, S.org.id));
    expect(await requestPasswordReset("salarie@ailleurs.example", M)).toMatchObject({ sent: true });
    await db
      .update(schema.organizations)
      .set({ createdVia: "inscription" })
      .where(eq(schema.organizations.id, S.org.id));
  });

  it("restaurant avec sa propre boîte : le lien part de la boîte d'ALTAIR (C13-079)", async () => {
    const B = await makeTenant("BoiteReliee");
    const [o] = await db.select().from(schema.users).where(eq(schema.users.id, B.userId));
    await db.insert(schema.integrationConnections).values({
      organizationId: B.org.id,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "autre.boite@example.com", senderName: "Resto", appUrl: "https://altair.example" },
    });
    const parRestaurant = async () =>
      (await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.organizationId, B.org.id))).length;
    await db
      .update(schema.users)
      // Propriétaire dont le compte vient d'une autre organisation : même protection.
      .set({ lastLoginAt: new Date(), createdByOrganizationId: T.org.id })
      .where(eq(schema.users.id, B.userId));
    expect(await requestPasswordReset(o!.email, M)).toMatchObject({ sent: true, organizationId: T.org.id });
    expect(await parRestaurant()).toBe(0);
    // Limite de l'heure atteinte : même règle pour le propriétaire.
    await db.insert(schema.auditLog).values(
      Array.from({ length: PLATFORM_RESET_MAX_PER_ORG_HOUR }, () => ({
        organizationId: B.org.id,
        userId: B.userId,
        action: "auth.reset_request",
        entityType: "user",
        entityId: B.userId,
        after: { emailed: true, via: "plateforme" },
      })),
    );
    expect(await requestPasswordReset(o!.email, M)).toEqual({ ok: true, sent: false });
    expect(await parRestaurant()).toBe(0);
    // Un salarié, lui, reçoit toujours son lien.
    const r = await inviteMember(B.ctx, {
      name: "Salarié",
      email: "salarie.boite@ailleurs.example",
      role: "staff",
      allEstablishments: true,
    });
    await acceptInvite(r.token!, PW, M);
    await login("salarie.boite@ailleurs.example", PW, M);
    expect(await requestPasswordReset("salarie.boite@ailleurs.example", M)).toMatchObject({
      sent: true,
      organizationId: B.org.id,
    });
  });

  it(`au plus ${PLATFORM_RESET_MAX_PER_ORG_HOUR} liens par heure pour un même restaurant par la boîte de la plateforme`, async () => {
    const emails: string[] = [];
    for (let i = 0; i < 4; i++) {
      const email = `equipe${i}@ailleurs.example`;
      const r = await inviteMember(S.ctx, { name: `Salarié ${i}`, email, role: "staff", allEstablishments: true });
      await acceptInvite(r.token!, PW, M);
      emails.push(email);
    }
    await db.update(schema.users).set({ lastLoginAt: new Date() }).where(inArray(schema.users.email, emails));
    let sent = 0;
    for (let k = 0; k < 3; k++)
      for (const e of emails) if ((await requestPasswordReset(e, { ...M, ip: `203.0.113.${70 + k}` })).sent) sent++;
    const [n] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, S.org.id),
          eq(schema.auditLog.action, "auth.reset_request"),
          sql`${schema.auditLog.after}->>'via' = 'plateforme'`,
          gt(schema.auditLog.createdAt, new Date(Date.now() - 3_600_000)),
        ),
      );
    expect(n!.n).toBe(PLATFORM_RESET_MAX_PER_ORG_HOUR);
    expect(sent).toBeLessThan(12);
  });

  it("le texte est aussi effacé après un échec définitif, ou 2 heures après la demande si l'e-mail n'est jamais parti ; jamais renvoyable", async () => {
    const [failing] = await db
      .insert(schema.emailOutbox)
      .values({
        organizationId: T.org.id,
        kind: PLATFORM_RESET_KIND,
        toEmail: "x@refus-temporaire.invalid",
        subject: "s",
        text: "https://altair.example/reinitialiser#jeton=secret-echec",
        attempts: 4,
      })
      .returning();
    await deliverOutbox(T.org.id);
    const [f] = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.id, failing!.id));
    expect(f).toMatchObject({ status: "echec", text: "(lien masqué après envoi)" });
    expect(canResend(f!)).toBe(false);
    const [stale] = await db
      .insert(schema.emailOutbox)
      .values({
        organizationId: T.org.id,
        kind: PLATFORM_RESET_KIND,
        toEmail: "y@test.local",
        subject: "s",
        text: "https://altair.example/reinitialiser#jeton=secret-vieux",
        createdAt: new Date(Date.now() - 3 * 3_600_000),
      })
      .returning();
    expect(await scrubExpiredLinks()).toBeGreaterThanOrEqual(1);
    const [st] = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.id, stale!.id));
    expect(st).toMatchObject({ status: "echec", text: "(lien masqué après envoi)" });
  });
});
