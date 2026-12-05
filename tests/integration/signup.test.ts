import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { login } from "@/lib/services/auth";
import { loadAccessContext } from "@/lib/services/access";
import { FOREIGN_EMAIL, requestPasswordReset } from "@/lib/services/password-reset";
import { inviteMember } from "@/lib/services/members";
import { isThrottled, recordFailure } from "@/lib/services/auth";
import { SIGNUP_LIMITS, SIGNUP_MAIL_KIND, SIGNUP_NOTICE_KIND, checkStamp, confirmSignupEmail, formStamp, purgeUnverifiedSignups, registerRestaurant, resendVerification, signupAvailability } from "@/lib/services/signup";
import { dismissGettingStarted, gettingStarted } from "@/lib/services/getting-started";
import { listEstablishments } from "@/lib/services/structure";
import { createSupplier } from "@/lib/services/purchases";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

const PW = "MonRestaurant-2026";
let ipN = 0;
/** Une adresse IP différente par test : les limites par IP ne se mélangent pas d'un test à l'autre. */
let META = { ip: "198.51.100.1", userAgent: "vitest" };
beforeEach(() => { ipN++; META = { ip: `198.51.100.${ipN}`, userAgent: "vitest" }; });
const old = () => formStamp(Date.now() - 10_000);
/** Marque liée à l'adresse IP du test (comme la page /inscription). */
const guard = () => ({ stamp: formStamp(Date.now() - 10_000, META.ip), honeypot: "" });
const input = (email: string, extra: Record<string, unknown> = {}) => ({
  companyName: "SAS Le Petit Zinc", establishmentName: "Le Petit Zinc", city: "Lyon", firstName: "Camille", lastName: "Durand", email, password: PW, acceptTerms: true, ...extra,
});
const lastMail = async (to: string, kind = SIGNUP_MAIL_KIND) => (await db.select().from(schema.emailOutbox)
  .where(and(eq(schema.emailOutbox.toEmail, to), eq(schema.emailOutbox.kind, kind))).orderBy(desc(schema.emailOutbox.createdAt)).limit(1))[0] ?? null;
const tokenOf = async (to: string) => /inscription\/confirmer#jeton=([\w-]+)/.exec((await lastMail(to))?.text ?? "")?.[1] ?? null;

let P: Awaited<ReturnType<typeof makeTenant>>;

beforeAll(async () => {
  await resetTestDatabase();
  P = await makeTenant("Plateforme");
});
afterAll(async () => { await pool.end(); });

describe("inscription : disponibilité", () => {
  it("sans boîte d'envoi de la plateforme : inscription indisponible, rien n'est créé", async () => {
    expect(await signupAvailability()).toEqual({ open: false, reason: "mail" });
    const r = await registerRestaurant(input("sansboite@test.local"), META, guard());
    expect(r).toMatchObject({ ok: false });
    expect((r as { error: string }).error).toMatch(/temporairement indisponible/);
    expect(await db.select().from(schema.users).where(eq(schema.users.email, "sansboite@test.local"))).toHaveLength(0);
  });

  it("avec la boîte connectée d'une organisation choisie : inscription ouverte (réglage en base ou variable d'environnement)", async () => {
    await db.insert(schema.integrationConnections).values({ organizationId: P.ctx.organizationId, provider: "gmail", status: "connected", secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "altair.plateforme@example.com", senderName: "ALTAIR", appUrl: "https://altair.example" } });
    process.env.ALTAIR_PLATFORM_MAIL_ORG = P.org.slug;
    expect(await signupAvailability()).toMatchObject({ open: true, organizationId: P.ctx.organizationId });
    delete process.env.ALTAIR_PLATFORM_MAIL_ORG;
    expect(await signupAvailability()).toEqual({ open: false, reason: "mail" });
    await db.update(schema.platformSettings).set({ mailOrganizationId: P.ctx.organizationId }).where(eq(schema.platformSettings.id, 1));
    expect(await signupAvailability()).toMatchObject({ open: true, organizationId: P.ctx.organizationId });
  });

  it("inscription fermée par la plateforme : refusée avec un message clair", async () => {
    await db.update(schema.platformSettings).set({ signupOpen: false }).where(eq(schema.platformSettings.id, 1));
    expect(await signupAvailability()).toEqual({ open: false, reason: "closed" });
    const r = await registerRestaurant(input("ferme@test.local"), META, guard());
    expect((r as { error: string }).error).toMatch(/fermées/);
    expect(await db.select().from(schema.users).where(eq(schema.users.email, "ferme@test.local"))).toHaveLength(0);
    await db.update(schema.platformSettings).set({ signupOpen: true }).where(eq(schema.platformSettings.id, 1));
  });
});

describe("inscription : création et confirmation", () => {
  let orgId = "";
  it("crée une organisation isolée (non démo), la société, l'établissement, le compte propriétaire et l'audit, en une fois", async () => {
    const r = await registerRestaurant(input("  Camille@Test.local "), META, guard());
    expect(r).toMatchObject({ ok: true, outcome: "created", sent: true, mailOrganizationId: P.ctx.organizationId });
    orgId = (r as { organizationId: string }).organizationId;
    const [org] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, orgId));
    expect(org).toMatchObject({ name: "SAS Le Petit Zinc", isDemo: false, createdVia: "inscription", modulePacks: ["haccp", "rh", "achats"] });
    expect(org!.slug).toMatch(/^sas-le-petit-zinc-[0-9a-f]{6}$/);
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, "camille@test.local"));
    expect(u).toMatchObject({ displayName: "Camille Durand", emailVerificationPending: true, createdByOrganizationId: orgId });
    const ms = await db.select().from(schema.memberships).where(eq(schema.memberships.userId, u!.id));
    expect(ms).toHaveLength(1);
    expect(ms[0]).toMatchObject({ organizationId: orgId, role: "owner", allEstablishments: true });
    const ctx = (await loadAccessContext(u!.id, orgId))!;
    const ests = await listEstablishments(ctx);
    expect(ests.map((x) => [x.e.name, x.e.city])).toEqual([["Le Petit Zinc", "Lyon"]]);
    const actions = (await db.select({ a: schema.auditLog.action }).from(schema.auditLog).where(eq(schema.auditLog.organizationId, orgId))).map((x) => x.a).sort();
    expect(actions).toEqual(["auth.signup", "company.create", "establishment.create", "organization.create"]);
    // L'e-mail part de la boîte de la plateforme, avec un lien de 24 heures ; rien dans la file de la nouvelle organisation.
    const m = await lastMail("camille@test.local");
    expect(m).toMatchObject({ organizationId: P.ctx.organizationId, subject: "ALTAIR : confirmez votre adresse e-mail" });
    expect(m!.text).toContain("https://altair.example/inscription/confirmer#jeton=");
    expect(await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.organizationId, orgId))).toHaveLength(0);
    const [inv] = await db.select().from(schema.accountInvites).where(and(eq(schema.accountInvites.userId, u!.id), eq(schema.accountInvites.purpose, "verify")));
    expect(Math.round((inv!.expiresAt.getTime() - inv!.createdAt.getTime()) / 3_600_000)).toBe(24);
    expect(inv!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(m!.text).not.toContain(inv!.tokenHash);
    // L'organisation de la plateforme ne voit rien de la nouvelle organisation.
    expect((await listEstablishments(P.ctx)).length).toBe(0);
  });

  it("les modules choisis à l'inscription sont enregistrés sur l'organisation (v0.194)", async () => {
    const r = await registerRestaurant(input("packs@test.local", { modulePacks: ["rh", "haccp"] }), META, guard());
    expect(r).toMatchObject({ ok: true, outcome: "created" });
    const [org] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, (r as { organizationId: string }).organizationId));
    expect(org!.modulePacks).toEqual(["haccp", "rh"]);
    expect(await registerRestaurant(input("aucun@test.local", { modulePacks: [] }), META, guard())).toMatchObject({ ok: false });
  });

  it("connexion refusée tant que l'adresse n'est pas confirmée (dit seulement avec le bon mot de passe)", async () => {
    expect(await login("camille@test.local", PW, META)).toEqual({ ok: false, reason: "unverified" });
    expect(await login("camille@test.local", "MauvaisMotDePasse-1", META)).toEqual({ ok: false, reason: "invalid" });
  });

  it("le lien confirme l'adresse une seule fois ; ensuite la connexion fonctionne", async () => {
    const token = (await tokenOf("camille@test.local"))!;
    expect(await confirmSignupEmail("jeton-inconnu", PW, META)).toEqual({ ok: false, reason: "invalid" });
    // Le lien seul ne suffit pas : il faut aussi le mot de passe choisi à l'inscription.
    expect(await confirmSignupEmail(token, "MauvaisMotDePasse-1", META)).toEqual({ ok: false, reason: "password" });
    expect(await confirmSignupEmail(token, PW, META)).toEqual({ ok: true, email: "camille@test.local" });
    expect(await confirmSignupEmail(token, PW, META)).toEqual({ ok: false, reason: "invalid" });
    const r = await login("camille@test.local", PW, META);
    expect(r.ok).toBe(true);
    const actions = (await db.select({ a: schema.auditLog.action }).from(schema.auditLog).where(eq(schema.auditLog.organizationId, orgId))).map((x) => x.a);
    expect(actions).toContain("auth.email_verified");
  });

  it("lien expiré : refusé ; le renvoi donne un nouveau lien et annule les précédents", async () => {
    const r = await registerRestaurant(input("expire@test.local", { companyName: "Bistrot Expiré" }), META, guard());
    expect(r).toMatchObject({ ok: true, outcome: "created" });
    const t1 = (await tokenOf("expire@test.local"))!;
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, "expire@test.local"));
    await db.update(schema.accountInvites).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.accountInvites.userId, u!.id));
    expect(await confirmSignupEmail(t1, PW, META)).toEqual({ ok: false, reason: "invalid" });
    expect(await resendVerification("EXPIRE@test.local", META)).toMatchObject({ ok: true, sent: true });
    const t2 = (await tokenOf("expire@test.local"))!;
    expect(t2).not.toBe(t1);
    expect(await resendVerification("expire@test.local", META)).toMatchObject({ ok: true, sent: true });
    const t3 = (await tokenOf("expire@test.local"))!;
    expect(await confirmSignupEmail(t2, PW, META)).toEqual({ ok: false, reason: "invalid" });
    expect(await confirmSignupEmail(t3, PW, META)).toMatchObject({ ok: true });
  });

  it("5 mauvais mots de passe avec le même lien : le lien cesse de fonctionner ; la confirmation ferme sessions et liens en cours", async () => {
    await registerRestaurant(input("essais@test.local", { companyName: "Essais SARL" }), META, guard());
    const t = (await tokenOf("essais@test.local"))!;
    for (let i = 1; i < SIGNUP_LIMITS.confirmAttempts; i++) {
      expect(await confirmSignupEmail(t, `Mauvais-${i}-motdepasse`, { ip: `192.0.2.${i}`, userAgent: "vitest" })).toEqual({ ok: false, reason: "password" });
    }
    expect(await confirmSignupEmail(t, "Mauvais-5-motdepasse", { ip: "192.0.2.5", userAgent: "vitest" })).toEqual({ ok: false, reason: "invalid" });
    expect(await confirmSignupEmail(t, PW, META)).toEqual({ ok: false, reason: "invalid" });
    // Nouveau lien : le bon mot de passe confirme, et un lien « reset » en attente cesse de fonctionner.
    expect(await resendVerification("essais@test.local", META)).toMatchObject({ ok: true, sent: true });
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, "essais@test.local"));
    const [m] = await db.select().from(schema.memberships).where(eq(schema.memberships.userId, u!.id));
    await db.insert(schema.accountInvites).values({ organizationId: m!.organizationId, userId: u!.id, tokenHash: "f".repeat(64), expiresAt: new Date(Date.now() + 3_600_000), createdBy: u!.id, purpose: "reset" });
    expect(await confirmSignupEmail((await tokenOf("essais@test.local"))!, PW, META)).toMatchObject({ ok: true });
    const open = await db.select().from(schema.accountInvites).where(and(eq(schema.accountInvites.userId, u!.id), sql`${schema.accountInvites.usedAt} IS NULL`));
    expect(open).toHaveLength(0);
  });

  it("renvoi : même réponse pour une adresse inconnue ou déjà confirmée, et au plus 3 liens par heure et par compte", async () => {
    expect(await resendVerification("personne@test.local", META)).toEqual({ ok: true, sent: false });
    expect(await resendVerification("camille@test.local", META)).toEqual({ ok: true, sent: false });
    await registerRestaurant(input("limite@test.local", { companyName: "Limite SARL" }), META, guard());
    expect((await resendVerification("limite@test.local", META)).ok).toBe(true);
    expect(await resendVerification("limite@test.local", META)).toMatchObject({ ok: true, sent: true });
    // 1 à l'inscription + 2 renvois = 3 : le suivant n'envoie rien, avec la même réponse.
    expect(await resendVerification("limite@test.local", META)).toEqual({ ok: true, sent: false, mailOrganizationId: P.ctx.organizationId });
    expect(SIGNUP_LIMITS.verifyPerUserHour).toBe(3);
  });
});

describe("inscription : adresse déjà utilisée", () => {
  it("réponse identique ; l'adresse reçoit un avertissement, aucun compte ni organisation n'est créé", async () => {
    const orgsBefore = (await db.select({ n: sql<number>`count(*)::int` }).from(schema.organizations))[0]!.n;
    const r = await registerRestaurant(input("Camille@test.local", { companyName: "Usurpateur" }), META, guard());
    expect(r).toMatchObject({ ok: true, outcome: "existing", sent: true });
    expect((await db.select({ n: sql<number>`count(*)::int` }).from(schema.organizations))[0]!.n).toBe(orgsBefore);
    const notice = await lastMail("camille@test.local", SIGNUP_NOTICE_KIND);
    expect(notice!.text).toMatch(/déjà un compte/);
    expect(notice!.text).not.toMatch(/jeton/);
    // Aucun nom de compte (peut être choisi par un restaurant) dans l'avertissement.
    expect(notice!.text.startsWith("Bonjour,\n")).toBe(true);
    // Le mot de passe du compte existant n'a pas changé.
    expect((await login("camille@test.local", PW, META)).ok).toBe(true);
    // Avertissements limités à 2 par 24 heures.
    await registerRestaurant(input("camille@test.local"), META, guard());
    expect(await registerRestaurant(input("camille@test.local"), META, guard())).toMatchObject({ ok: true, outcome: "existing", sent: false });
  });

  it("compte d'une organisation existante (invité, salarié…) : jamais rattaché, avertissement seulement", async () => {
    const T = await makeTenant("Existant");
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, T.userId));
    const r = await registerRestaurant(input(u!.email), META, guard());
    expect(r).toMatchObject({ ok: true, outcome: "existing" });
    expect(await db.select().from(schema.memberships).where(eq(schema.memberships.userId, T.userId))).toHaveLength(1);
    // Compte jamais connecté (créé par un restaurant) : personne à prévenir, aucun avertissement.
    expect(r).toMatchObject({ sent: false });
    expect(await lastMail(u!.email, SIGNUP_NOTICE_KIND)).toBeFalsy();
  });

  it("inscription encore non confirmée avec la même adresse : la nouvelle remplace l'ancienne (mot de passe compris), pas de seconde organisation", async () => {
    // Quelqu'un s'inscrit avec l'adresse d'une autre personne et son propre mot de passe…
    await registerRestaurant(input("double@test.local", { companyName: "Double Un", password: "Usurpateur-2026" }), META, guard());
    const tAttaquant = (await tokenOf("double@test.local"))!;
    // … puis la vraie personne s'inscrit à son tour avec ses informations.
    const r = await registerRestaurant(input("double@test.local", { companyName: "Double Deux", firstName: "Vraie", lastName: "Personne" }), META, guard());
    expect(r).toMatchObject({ ok: true, outcome: "resent", sent: true });
    expect(await db.select().from(schema.organizations).where(eq(schema.organizations.name, "Double Un"))).toHaveLength(0);
    const [org] = await db.select().from(schema.organizations).where(eq(schema.organizations.name, "Double Deux"));
    expect(org).toMatchObject({ createdVia: "inscription" });
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, "double@test.local"));
    expect(u!.displayName).toBe("Vraie Personne");
    // L'ancien lien ne marche plus ; le nouveau ne confirme qu'avec le mot de passe de la dernière inscription.
    expect(await confirmSignupEmail(tAttaquant, "Usurpateur-2026", META)).toEqual({ ok: false, reason: "invalid" });
    const t = (await tokenOf("double@test.local"))!;
    expect(await confirmSignupEmail(t, "Usurpateur-2026", META)).toEqual({ ok: false, reason: "password" });
    // Le texte de l'e-mail ne reprend rien de ce que le visiteur a saisi.
    const mail = await lastMail("double@test.local");
    expect(mail!.text).not.toMatch(/Double|Vraie|Personne|Camille|Zinc/);
    expect(mail!.text).toMatch(/Si vous n'avez pas demandé cette inscription, ignorez ce message/);
  });

  it("inscription non confirmée : ne bloque pas une organisation qui invite cette adresse (inscription libérée)", async () => {
    await registerRestaurant(input("squat@test.local", { companyName: "Squat SARL", password: "Usurpateur-2026" }), META, guard());
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, "squat@test.local"));
    const [squatM] = await db.select().from(schema.memberships).where(eq(schema.memberships.userId, u!.id));
    const B = await makeTenant("Employeur");
    const inv = await inviteMember(B.ctx, { email: "squat@test.local", name: "Chef", role: "manager", allEstablishments: true, establishmentIds: [] });
    expect(inv.token).toBeTruthy();
    const ms = await db.select().from(schema.memberships).where(eq(schema.memberships.userId, u!.id));
    expect(ms.map((m) => m.organizationId)).toEqual([B.ctx.organizationId]);
    const [after] = await db.select().from(schema.users).where(eq(schema.users.id, u!.id));
    expect(after).toMatchObject({ emailVerificationPending: false, createdByOrganizationId: B.ctx.organizationId });
    // Le mot de passe du formulaire ne sert plus à rien, l'ancien lien de confirmation non plus.
    expect((await login("squat@test.local", "Usurpateur-2026", META)).ok).toBe(false);
    const [old] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, squatM!.organizationId));
    expect(old!.name).toBe("Inscription non confirmée (effacée)");
    // Un compte confirmé, lui, reste refusé.
    const C = await makeTenant("Autre");
    await expect(inviteMember(C.ctx, { email: "camille@test.local", name: "Camille", role: "manager", allEstablishments: true, establishmentIds: [] })).rejects.toThrow(FOREIGN_EMAIL);
  });
});

describe("inscription : protections contre les abus", () => {
  it("champ piège rempli : même réponse qu'un succès, rien n'est créé", async () => {
    const r = await registerRestaurant(input("robot@test.local"), META, { stamp: old(), honeypot: "http://spam.example" });
    expect(r).toEqual({ ok: true, outcome: "ignored", sent: false });
    expect(await db.select().from(schema.users).where(eq(schema.users.email, "robot@test.local"))).toHaveLength(0);
  });

  it("formulaire envoyé trop vite, marque absente ou trafiquée : refusé", async () => {
    expect(checkStamp(formStamp())).toBe("fast");
    expect(checkStamp(old())).toBe("ok");
    expect(checkStamp("inscription:1700000000000")).toBe("expired");
    expect(checkStamp(formStamp(Date.now() - SIGNUP_LIMITS.maxFormAgeMs - 1000))).toBe("expired");
    const r = await registerRestaurant(input("rapide@test.local"), META, { stamp: formStamp(Date.now(), META.ip), honeypot: "" });
    expect((r as { error: string }).error).toMatch(/trop vite/);
    // Marque obtenue depuis une autre adresse IP : refusée.
    expect(checkStamp(formStamp(Date.now() - 10_000, "203.0.113.50"), Date.now(), "203.0.113.51")).toBe("expired");
    const r3 = await registerRestaurant(input("rapide@test.local"), META, { stamp: formStamp(Date.now() - 10_000, "203.0.113.50"), honeypot: "" });
    expect((r3 as { error: string }).error).toMatch(/rechargez/);
    const r2 = await registerRestaurant(input("rapide@test.local"), META, { stamp: "", honeypot: "" });
    expect((r2 as { error: string }).error).toMatch(/rechargez/);
  });

  it("champs obligatoires, longueurs maximales, conditions acceptées et règles du mot de passe", async () => {
    const err = async (extra: Record<string, unknown>) => ((await registerRestaurant(input("champs@test.local", extra), META, guard())) as { error?: string }).error;
    expect(await err({ companyName: "x".repeat(121) })).toMatch(/120 caractères/);
    expect(await err({ city: "" })).toMatch(/Ville obligatoire/);
    expect(await err({ email: `${"a".repeat(195)}@test.local` })).toMatch(/trop longue/);
    expect(await err({ acceptTerms: false })).toMatch(/conditions d'utilisation/);
    expect(await err({ password: "court1" })).toMatch(/12 caractères/);
    expect(await err({ password: "sanschiffresdutout" })).toMatch(/lettres et des chiffres/);
    expect(await db.select().from(schema.users).where(eq(schema.users.email, "champs@test.local"))).toHaveLength(0);
  });

  it("au plus 5 inscriptions par heure depuis une même adresse IP", async () => {
    for (let i = 0; i < SIGNUP_LIMITS.perIpHour; i++) {
      expect(await registerRestaurant(input(`ip${i}@test.local`, { companyName: `IP ${i}` }), META, guard())).toMatchObject({ ok: true });
    }
    const r = await registerRestaurant(input("ip-trop@test.local"), META, guard());
    expect((r as { error: string }).error).toMatch(/Trop de demandes/);
    expect(await db.select().from(schema.users).where(eq(schema.users.email, "ip-trop@test.local"))).toHaveLength(0);
    // Les inscriptions ne comptent pas comme des échecs de connexion pour cette adresse IP.
    expect(await isThrottled(META.ip)).toBe(false);
    for (let i = 0; i < 20; i++) await recordFailure(META.ip, "login");
    expect(await isThrottled(META.ip)).toBe(true);
  });

  it("limite globale de la boîte de la plateforme : au-delà, inscription suspendue (toutes adresses IP) et alerte au journal", async () => {
    const fake = Array.from({ length: SIGNUP_LIMITS.platformMailsPerHour }, (_, i) => ({ organizationId: P.ctx.organizationId, kind: SIGNUP_MAIL_KIND, toEmail: `masse${i}@test.local`, subject: "x", text: "x" }));
    await db.insert(schema.emailOutbox).values(fake);
    try {
      const r = await registerRestaurant(input("masse@test.local"), META, guard());
      expect((r as { error: string }).error).toMatch(/Trop d'inscriptions en ce moment/);
      expect(await db.select().from(schema.users).where(eq(schema.users.email, "masse@test.local"))).toHaveLength(0);
      expect(await registerRestaurant(input("masse2@test.local"), { ip: "203.0.113.77", userAgent: "vitest" }, { stamp: formStamp(Date.now() - 10_000, "203.0.113.77"), honeypot: "" })).toMatchObject({ ok: false });
      expect(await resendVerification("limite@test.local", { ip: "203.0.113.78", userAgent: "vitest" })).toMatchObject({ ok: true, sent: false });
      const alerts = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "platform.signup_mail_limit"));
      expect(alerts).toHaveLength(1);
    } finally {
      await db.delete(schema.emailOutbox).where(sql`${schema.emailOutbox.toEmail} LIKE 'masse%@test.local'`);
    }
  });
});

describe("après l'inscription", () => {
  it("mot de passe oublié : jamais envoyé par la boîte de la plateforme (celle d'un autre restaurant) ; rien ne part sans boîte à soi", async () => {
    const before = (await db.select({ n: sql<number>`count(*)::int` }).from(schema.emailOutbox).where(eq(schema.emailOutbox.toEmail, "camille@test.local")))[0]!.n;
    const r = await requestPasswordReset("camille@test.local", META);
    expect(r).toEqual({ ok: true, sent: false });
    expect((await db.select({ n: sql<number>`count(*)::int` }).from(schema.emailOutbox).where(eq(schema.emailOutbox.toEmail, "camille@test.local")))[0]!.n).toBe(before);
  });

  it("liste « Bien démarrer » calculée sur les vraies données, réservée à la direction, masquable", async () => {
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, "camille@test.local"));
    const [m] = await db.select().from(schema.memberships).where(eq(schema.memberships.userId, u!.id));
    const ctx = (await loadAccessContext(u!.id, m!.organizationId))!;
    const g = await gettingStarted(ctx);
    expect(g.show).toBe(true);
    expect(g.done).toBe(0);
    expect(g.steps.find((s) => s.key === "cashpad")).toMatchObject({ soon: true, href: null, done: false });
    expect(g.steps.every((s) => s.soon || s.href?.startsWith("/"))).toBe(true);
    await createSupplier(ctx, { name: "Metro" });
    expect((await gettingStarted(ctx)).steps.find((s) => s.key === "fournisseur")!.done).toBe(true);
    // L'organisation de la plateforme (installée autrement) n'affiche pas la liste.
    expect((await gettingStarted(P.ctx)).show).toBe(false);
    await expect(gettingStarted({ ...ctx, role: "staff" })).rejects.toBeInstanceOf(PermissionDeniedError);
    await dismissGettingStarted(ctx);
    expect((await gettingStarted(ctx)).show).toBe(false);
  });

  it("inscriptions jamais confirmées : effacées après 7 jours (adresse libérée) ; les comptes confirmés restent", async () => {
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, "double@test.local"));
    expect(await purgeUnverifiedSignups(new Date())).toBe(0);
    const n = await purgeUnverifiedSignups(new Date(Date.now() + 8 * 86_400_000));
    expect(n).toBeGreaterThan(0);
    const [after] = await db.select().from(schema.users).where(eq(schema.users.id, u!.id));
    expect(after!.email).toMatch(/@invalid\.altair$/);
    expect(after!.displayName).toBe("Inscription non confirmée");
    expect(after!.disabledAt).not.toBeNull();
    expect(await db.select().from(schema.users).where(eq(schema.users.email, "double@test.local"))).toHaveLength(0);
    // L'adresse est de nouveau libre pour une vraie inscription.
    expect(await registerRestaurant(input("double@test.local", { companyName: "Double Trois" }), META, guard())).toMatchObject({ ok: true, outcome: "created" });
    expect(await db.select().from(schema.users).where(eq(schema.users.email, "camille@test.local"))).toHaveLength(1);
    expect((await login("camille@test.local", PW, META)).ok).toBe(true);
  });
});
