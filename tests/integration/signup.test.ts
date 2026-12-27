import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { hashPassword, isThrottled, login, recordFailure, THROTTLE_MAX_FAILURES } from "@/lib/services/core/auth";
import { loadAccessContext } from "@/lib/services/core/access";
import { requestPasswordReset } from "@/lib/services/account/password-reset";
import {
  EXISTING_MESSAGE,
  SIGNUP_LIMITS,
  checkStamp,
  confirmSignupEmail,
  formStamp,
  lookupSiretForSignup,
  purgeUnverifiedSignups,
  registerRestaurant,
  resendVerification,
  resendVerificationByAltair,
  signupAvailability,
} from "@/lib/services/account/signup";
import { correctAccountEmail, searchAccounts } from "@/lib/services/platform/platform-accounts";
import { PURGED_SIGNUP_NAME } from "@/lib/platform/client-filters";
import { chooserSummary, setModulePacks } from "@/lib/services/account/module-packs";
import { dismissGettingStarted, gettingStarted } from "@/lib/services/account/getting-started";
import { listEstablishments } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { connectPlatformMailbox, makeTenant, resetTestDatabase } from "./helpers";

/**
 * Inscription publique depuis v0.685 (décision du porteur du 20/12/2026, qui annule celle du 05/12) : compte créé en attente,
 * lien de confirmation envoyé par la boîte de la plateforme, connexion refusée tant que l'adresse n'est pas confirmée.
 */
const PW = "MonRestaurant-2026";
let ipN = 0;
/** Une adresse IP différente par test : les limites par IP ne se mélangent pas d'un test à l'autre. */
let META = { ip: "198.51.100.1", userAgent: "vitest" };
beforeEach(() => {
  ipN++;
  META = { ip: `198.51.100.${ipN}`, userAgent: "vitest" };
});
const old = () => formStamp(Date.now() - 10_000);
/** Marque liée à l'adresse IP du test (comme la page /inscription). */
const guard = () => ({ stamp: formStamp(Date.now() - 10_000, META.ip), honeypot: "" });
const input = (email: string, extra: Record<string, unknown> = {}) => ({
  companyName: "SAS Le Petit Zinc",
  establishmentName: "Le Petit Zinc",
  city: "Lyon",
  firstName: "Camille",
  lastName: "Durand",
  email,
  password: PW,
  acceptTerms: true,
  ...extra,
});
const outboxTo = async (to: string) =>
  (
    await db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.emailOutbox)
      .where(eq(schema.emailOutbox.toEmail, to))
  )[0]!.n;

/** Lien du dernier e-mail de confirmation envoyé à cette adresse (le jeton n'existe en clair que dans l'e-mail). */
const linkToken = async (to: string) => {
  const rows = await db
    .select({ text: schema.emailOutbox.text, kind: schema.emailOutbox.kind })
    .from(schema.emailOutbox)
    .where(eq(schema.emailOutbox.toEmail, to))
    .orderBy(sql`${schema.emailOutbox.createdAt} desc`);
  const m = /\/inscription\/confirmer#jeton=([\w-]+)/.exec(rows.find((r) => r.kind === "inscription")?.text ?? "");
  return m?.[1] ?? "";
};

let P: Awaited<ReturnType<typeof makeTenant>>;

beforeAll(async () => {
  await resetTestDatabase();
  P = await makeTenant("Plateforme");
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, P.userId));
});
afterAll(async () => {
  await pool.end();
});

describe("inscription : disponibilité", () => {
  it("fermée sans boîte d'envoi de la plateforme : aucun compte qui ne pourrait pas être confirmé", async () => {
    expect(await signupAvailability()).toEqual({ open: false, reason: "mail" });
    const r = await registerRestaurant(input("sansboite@test.local"), META, guard());
    expect((r as { error: string }).error).toMatch(/e-mails de confirmation/);
    expect(await db.select().from(schema.users).where(eq(schema.users.email, "sansboite@test.local"))).toHaveLength(0);
  });

  it("ouverte avec la boîte d'envoi de la plateforme", async () => {
    await connectPlatformMailbox(P.org.id);
    expect(await signupAvailability()).toEqual({ open: true });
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

describe("inscription : création et confirmation de l'adresse e-mail", () => {
  let orgId = "";
  it("crée une organisation isolée, la société, l'établissement, le compte propriétaire EN ATTENTE, l'audit et le lien", async () => {
    const r = await registerRestaurant(input("  Camille@Test.local "), META, guard());
    expect(r).toMatchObject({
      ok: true,
      outcome: "created",
      sent: true,
      email: "camille@test.local",
      mailOrganizationId: P.org.id,
    });
    orgId = (r as { organizationId: string }).organizationId;
    const [org] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, orgId));
    expect(org).toMatchObject({
      name: "SAS Le Petit Zinc",
      isDemo: false,
      createdVia: "inscription",
      modulePacks: ["haccp", "rh", "achats", "marketing", "finance"],
      modulesChosenAt: null,
      requireMfa: false,
    });
    expect(org!.slug).toMatch(/^sas-le-petit-zinc-[0-9a-f]{6}$/);
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, "camille@test.local"));
    expect(u).toMatchObject({
      displayName: "Camille Durand",
      emailVerificationPending: true,
      createdByOrganizationId: orgId,
    });
    const ms = await db.select().from(schema.memberships).where(eq(schema.memberships.userId, u!.id));
    expect(ms).toHaveLength(1);
    expect(ms[0]).toMatchObject({ organizationId: orgId, role: "owner", allEstablishments: true });
    const ctx = (await loadAccessContext(u!.id, orgId))!;
    expect((await listEstablishments(ctx)).map((x) => [x.e.name, x.e.city])).toEqual([["Le Petit Zinc", "Lyon"]]);
    const actions = (
      await db
        .select({ a: schema.auditLog.action })
        .from(schema.auditLog)
        .where(eq(schema.auditLog.organizationId, orgId))
    )
      .map((x) => x.a)
      .sort();
    expect(actions).toEqual(["auth.signup", "company.create", "establishment.create", "organization.create"]);
    // Un seul e-mail, envoyé par la boîte de la plateforme, sans aucun texte saisi par le visiteur.
    const mails = await db
      .select()
      .from(schema.emailOutbox)
      .where(eq(schema.emailOutbox.toEmail, "camille@test.local"));
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ organizationId: P.org.id, kind: "inscription" });
    expect(mails[0]!.subject).toBe("ALTAIR : confirmez votre adresse e-mail");
    expect(mails[0]!.text).not.toMatch(/Petit Zinc|Camille/);
    expect(await linkToken("camille@test.local")).toMatch(/^[\w-]{40,}$/);
    const inv = await db.select().from(schema.accountInvites).where(eq(schema.accountInvites.userId, u!.id));
    expect(inv).toHaveLength(1);
    expect(inv[0]).toMatchObject({ purpose: "verify", usedAt: null });
    // L'organisation de la plateforme ne voit rien de la nouvelle organisation.
    expect((await listEstablishments(P.ctx)).length).toBe(0);
  });

  it("connexion refusée tant que l'adresse n'est pas confirmée (dit seulement avec le bon mot de passe)", async () => {
    expect(await login("camille@test.local", PW, META)).toEqual({ ok: false, reason: "unverified" });
    expect(await login("camille@test.local", "MauvaisMotDePasse-1", META)).toMatchObject({
      ok: false,
      reason: "invalid",
    });
  });

  it("confirmation : le lien seul ne suffit pas, le mot de passe choisi est demandé ; puis connexion possible", async () => {
    const token = await linkToken("camille@test.local");
    expect(await confirmSignupEmail(token, "MauvaisMotDePasse-1", META)).toEqual({ ok: false, reason: "password" });
    expect(await confirmSignupEmail("jeton-invente", PW, META)).toEqual({ ok: false, reason: "invalid" });
    await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, P.org.id));
    expect(await confirmSignupEmail(token, PW, META)).toEqual({ ok: true, email: "camille@test.local" });
    await db.update(schema.organizations).set({ isTest: false }).where(eq(schema.organizations.id, P.org.id));
    // L'équipe ALTAIR l'apprend, une seule fois, sans e-mail (C14-218).
    const told = await db
      .select({ title: schema.notifications.title, userId: schema.notifications.userId })
      .from(schema.notifications)
      .where(eq(schema.notifications.kind, "client_inscrit"));
    expect(told).toEqual([{ title: "SAS Le Petit Zinc vient de s'inscrire", userId: P.userId }]);
    // Lien à usage unique.
    expect(await confirmSignupEmail(token, PW, META)).toEqual({ ok: false, reason: "invalid" });
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, "camille@test.local"));
    expect(u!.emailVerificationPending).toBe(false);
    // Adresse confirmée : la place de lancement est prise à cet instant, pas au simple envoi du formulaire.
    const offers = await db.select().from(schema.billingAccounts);
    expect(offers.map((o) => [o.organizationId, o.offer])).toEqual([[orgId, "lancement"]]);
    expect((await login("camille@test.local", PW, META)).ok).toBe(true);
  });

  it("lien de confirmation : 20 essais ensemble, 5 mots de passe examinés au plus (C13-013)", async () => {
    const ip = "10.13.1.1";
    const form = { stamp: formStamp(Date.now() - 10_000, ip), honeypot: "" };
    await registerRestaurant(input("rafale-lien@test.local"), { ...META, ip }, form);
    const token = await linkToken("rafale-lien@test.local");
    const r = await Promise.all(
      Array.from({ length: 20 }, (_, i) => confirmSignupEmail(token, `faux-${i}`, { ...META, ip: `10.13.2.${i}` })),
    );
    expect(r.every((x) => !x.ok)).toBe(true);
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, "rafale-lien@test.local"));
    const seen = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, u!.id));
    expect(seen.filter((x) => x.action === "auth.email_verify_failed").length).toBeLessThanOrEqual(5);
  });

  it("modules à choisir à la première connexion : le choix les enregistre et ferme l'écran", async () => {
    const r = await registerRestaurant(input("packs@test.local", { modulePacks: ["rh"] }), META, guard());
    expect(r).toMatchObject({ ok: true, outcome: "created" });
    const orgId2 = (r as { organizationId: string }).organizationId;
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, "packs@test.local"));
    const ctx = (await loadAccessContext(u!.id, orgId2))!;
    expect(await setModulePacks(ctx, ["rh", "haccp"])).toEqual(["haccp", "rh"]);
    const [org] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, orgId2));
    expect(org!.modulePacks).toEqual(["haccp", "rh"]);
    expect(org!.modulesChosenAt).toBeInstanceOf(Date);
    expect(await chooserSummary(ctx)).toMatchObject({
      companyName: "SAS Le Petit Zinc",
      establishmentName: "Le Petit Zinc",
      filled: [],
    });
  });

  it("fiche remplie depuis le SIRET : société, mentions employeur, établissement et coordonnées enregistrés", async () => {
    const r = await registerRestaurant(
      input("siret@test.local", {
        siret: "732 829 320 00074",
        legalForm: "SAS",
        vatNumber: "fr 44 732829320",
        registeredAddress: "1 Rue du Siège, 69001 Lyon",
        representativeName: "Camille DURAND",
        representativeTitle: "Président de SAS",
        urssaf: "URSSAF Rhône-Alpes",
        addressLine: "12 Rue de la Paix",
        postalCode: "69002",
        apeCode: "5610a",
        idcc: "1979",
        contactEmail: " Contact@PetitZinc.fr ",
        contactPhone: "04 78 00 00 00",
      }),
      META,
      guard(),
    );
    expect(r).toMatchObject({ ok: true, outcome: "created" });
    const orgId3 = (r as { organizationId: string }).organizationId;
    const [c] = await db.select().from(schema.companies).where(eq(schema.companies.organizationId, orgId3));
    expect(c).toMatchObject({
      legalName: "SAS Le Petit Zinc",
      legalForm: "SAS",
      siren: "732829320",
      vatNumber: "FR44732829320",
      hrSettings: {
        representativeName: "Camille DURAND",
        representativeTitle: "Président de SAS",
        registeredAddress: "1 Rue du Siège, 69001 Lyon",
        urssaf: "URSSAF Rhône-Alpes",
      },
    });
    const [e] = await db.select().from(schema.establishments).where(eq(schema.establishments.organizationId, orgId3));
    expect(e).toMatchObject({
      name: "Le Petit Zinc",
      siret: "73282932000074",
      addressLine: "12 Rue de la Paix",
      postalCode: "69002",
      city: "Lyon",
      apeCode: "56.10A",
      idcc: "1979",
      contactEmail: "contact@petitzinc.fr",
      contactPhone: "+33478000000",
    });
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, "siret@test.local"));
    const ctx = (await loadAccessContext(u!.id, orgId3))!;
    expect((await chooserSummary(ctx)).filled).toEqual([
      "SIRET",
      "TVA intracommunautaire",
      "code APE",
      "convention collective",
      "mentions employeur",
    ]);
  });

  it("fiche invalide : SIRET, code postal ou e-mail de la société refusés avec un message clair", async () => {
    expect(
      await registerRestaurant(input("bad1@test.local", { siret: "12345678901234" }), META, guard()),
    ).toMatchObject({ ok: false, field: "siret" });
    expect(await registerRestaurant(input("bad2@test.local", { postalCode: "7500" }), META, guard())).toMatchObject({
      ok: false,
      error: "Code postal : 5 chiffres.",
    });
    expect(
      await registerRestaurant(input("bad3@test.local", { contactEmail: "pas-un-mail" }), META, guard()),
    ).toMatchObject({ ok: false, error: expect.stringMatching(/^E-mail de la société : vérifiez/) });
  });
});

describe("inscription : recherche du SIRET", () => {
  const fetcher = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      results: [
        {
          siren: "732829320",
          nom_raison_sociale: "LE PETIT ZINC",
          nature_juridique: "5710",
          siege: {
            siret: "73282932000074",
            code_postal: "69002",
            libelle_commune: "LYON",
            numero_voie: "12",
            type_voie: "RUE",
            libelle_voie: "DE LA PAIX",
            activite_principale: "56.10A",
          },
          dirigeants: [
            {
              type_dirigeant: "personne physique",
              nom: "DURAND",
              prenoms: "Camille Marie",
              qualite: "Président de SAS",
            },
          ],
        },
      ],
    }),
  });

  it("renvoie la fiche de l'annuaire, sans rien enregistrer", async () => {
    const orgsBefore = (await db.select({ n: sql<number>`count(*)::int` }).from(schema.organizations))[0]!.n;
    const f = await lookupSiretForSignup("732 829 320 00074", META, db, fetcher);
    expect(f).toMatchObject({
      siret: "73282932000074",
      legalForm: "SAS",
      city: "Lyon",
      apeCode: "56.10A",
      representative: { name: "Camille DURAND", isCompany: false },
    });
    expect((await db.select({ n: sql<number>`count(*)::int` }).from(schema.organizations))[0]!.n).toBe(orgsBefore);
  });

  it("limitée par adresse IP, et fermée quand l'inscription l'est", async () => {
    for (let i = 0; i < SIGNUP_LIMITS.siretLookupsPerIpHour; i++) await recordFailure(META.ip, "signup_siret");
    await expect(lookupSiretForSignup("73282932000074", META, db, fetcher)).rejects.toThrow(/Trop de recherches/);
    await db.update(schema.platformSettings).set({ signupOpen: false }).where(eq(schema.platformSettings.id, 1));
    await expect(
      lookupSiretForSignup("73282932000074", { ip: "203.0.113.9", userAgent: "vitest" }, db, fetcher),
    ).rejects.toThrow(/fermées/);
    await db.update(schema.platformSettings).set({ signupOpen: true }).where(eq(schema.platformSettings.id, 1));
  });
});

describe("inscription : adresse déjà utilisée", () => {
  it("compte actif : refusé avec un message clair, rien n'est créé ni modifié", async () => {
    const orgsBefore = (await db.select({ n: sql<number>`count(*)::int` }).from(schema.organizations))[0]!.n;
    const r = await registerRestaurant(
      input("Camille@test.local", { companyName: "Usurpateur", password: "Usurpateur-2026" }),
      META,
      guard(),
    );
    expect(r).toEqual({ ok: false, error: EXISTING_MESSAGE, outcome: "existing" });
    expect((await db.select({ n: sql<number>`count(*)::int` }).from(schema.organizations))[0]!.n).toBe(orgsBefore);
    expect((await login("camille@test.local", PW, META)).ok).toBe(true);
    expect((await login("camille@test.local", "Usurpateur-2026", META)).ok).toBe(false);
  });

  it("compte d'une organisation existante (invité, salarié…) : jamais rattaché", async () => {
    const T = await makeTenant("Existant");
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, T.userId));
    expect(await registerRestaurant(input(u!.email), META, guard())).toMatchObject({ ok: false, outcome: "existing" });
    expect(await db.select().from(schema.memberships).where(eq(schema.memberships.userId, T.userId))).toHaveLength(1);
  });

  it("inscription jamais confirmée : reprise par la nouvelle, toujours à confirmer avec un nouveau lien", async () => {
    const [org] = await db
      .insert(schema.organizations)
      .values({ name: "Ancienne", slug: "ancienne-0001", createdVia: "inscription", requireMfa: true })
      .returning();
    const [u] = await db
      .insert(schema.users)
      .values({
        email: "ancien@test.local",
        displayName: "Ancien",
        passwordHash: await hashPassword("Ancien-2026"),
        emailVerificationPending: true,
        createdByOrganizationId: org!.id,
      })
      .returning();
    await db
      .insert(schema.memberships)
      .values({ userId: u!.id, organizationId: org!.id, role: "owner", allEstablishments: true });
    await db.insert(schema.companies).values({ organizationId: org!.id, legalName: "Ancienne" });
    const r = await registerRestaurant(input("ancien@test.local", { companyName: "Nouvelle" }), META, guard());
    expect(r).toMatchObject({ ok: true, outcome: "created", sent: true, organizationId: org!.id });
    const [o] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, org!.id));
    expect(o).toMatchObject({
      name: "Nouvelle",
      modulePacks: ["haccp", "rh", "achats", "marketing", "finance"],
      modulesChosenAt: null,
      requireMfa: false,
    });
    expect(await login("ancien@test.local", PW, META)).toEqual({ ok: false, reason: "unverified" });
    expect((await login("ancien@test.local", "Ancien-2026", META)).ok).toBe(false);
    expect(await confirmSignupEmail(await linkToken("ancien@test.local"), PW, META)).toMatchObject({ ok: true });
    expect((await login("ancien@test.local", PW, META)).ok).toBe(true);
  });

  it("compte encore en attente : plus jamais activé par une simple connexion", async () => {
    const T = await makeTenant("Attente");
    await db.update(schema.users).set({ emailVerificationPending: true }).where(eq(schema.users.id, T.userId));
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, T.userId));
    expect(await login(u!.email, "MotDePasseTest-123", META)).toEqual({ ok: false, reason: "unverified" });
    const [after] = await db.select().from(schema.users).where(eq(schema.users.id, T.userId));
    expect(after!.emailVerificationPending).toBe(true);
  });
});

describe("inscription : protections contre les abus", () => {
  it("champ piège rempli : rien n'est créé", async () => {
    const r = await registerRestaurant(input("robot@test.local"), META, {
      stamp: old(),
      honeypot: "http://spam.example",
    });
    expect(r).toEqual({ ok: true, outcome: "ignored", sent: false });
    expect(await db.select().from(schema.users).where(eq(schema.users.email, "robot@test.local"))).toHaveLength(0);
  });

  it("formulaire envoyé trop vite, marque absente ou trafiquée : refusé", async () => {
    expect(checkStamp(formStamp())).toBe("fast");
    expect(checkStamp(old())).toBe("ok");
    expect(checkStamp("inscription:1700000000000")).toBe("expired");
    expect(checkStamp(formStamp(Date.now() - SIGNUP_LIMITS.maxFormAgeMs - 1000))).toBe("expired");
    const r = await registerRestaurant(input("rapide@test.local"), META, {
      stamp: formStamp(Date.now(), META.ip),
      honeypot: "",
    });
    expect((r as { error: string }).error).toMatch(/trop vite/);
    expect(checkStamp(formStamp(Date.now() - 10_000, "203.0.113.50"), Date.now(), "203.0.113.51")).toBe("expired");
    const r2 = await registerRestaurant(input("rapide@test.local"), META, { stamp: "", honeypot: "" });
    expect(r2).toMatchObject({ ok: false, outcome: "expired", error: expect.stringMatching(/saisie est gardée/) });
  });

  it("champs obligatoires, longueurs maximales, conditions acceptées et règles du mot de passe", async () => {
    const err = async (extra: Record<string, unknown>) =>
      ((await registerRestaurant(input("champs@test.local", extra), META, guard())) as { error?: string }).error;
    expect(await err({ companyName: "x".repeat(121) })).toMatch(/120 caractères/);
    expect(await err({ city: "" })).toMatch(/Ville obligatoire/);
    expect(await err({ email: `${"a".repeat(195)}@test.local` })).toMatch(/trop longue/);
    expect(await err({ acceptTerms: false })).toMatch(/conditions d'utilisation/);
    expect(await err({ password: "court" })).toMatch(/12 caractères/);
    expect(await db.select().from(schema.users).where(eq(schema.users.email, "champs@test.local"))).toHaveLength(0);
  });

  it("une rafale d'inscriptions au même instant ne dépasse pas la limite par connexion", async () => {
    const ip = { ...META, ip: "203.0.113.77" };
    const r = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        registerRestaurant(input(`rafale${i}@test.local`, { companyName: `Rafale ${i}` }), ip, {
          stamp: formStamp(Date.now() - 10_000, ip.ip),
          honeypot: "",
        }),
      ),
    );
    expect(r.filter((x) => x.ok)).toHaveLength(SIGNUP_LIMITS.perIpHour);
  });

  it("au plus 5 inscriptions par heure depuis une même adresse IP", async () => {
    for (let i = 0; i < SIGNUP_LIMITS.perIpHour; i++) {
      expect(
        await registerRestaurant(input(`ip${i}@test.local`, { companyName: `IP ${i}` }), META, guard()),
      ).toMatchObject({ ok: true });
    }
    const r = await registerRestaurant(input("ip-trop@test.local"), META, guard());
    expect((r as { error: string }).error).toMatch(/Trop de demandes/);
    expect(await db.select().from(schema.users).where(eq(schema.users.email, "ip-trop@test.local"))).toHaveLength(0);
    expect(await isThrottled(META.ip)).toBe(false);
    for (let i = 0; i < THROTTLE_MAX_FAILURES; i++) await recordFailure(META.ip, "login");
    expect(await isThrottled(META.ip)).toBe(true);
  });
});

describe("après l'inscription", () => {
  it("mot de passe oublié : jamais envoyé par la boîte d'un autre restaurant ; rien ne part sans boîte à soi", async () => {
    const before = await outboxTo("camille@test.local");
    expect(await requestPasswordReset("camille@test.local", META)).toEqual({ ok: true, sent: false });
    expect(await outboxTo("camille@test.local")).toBe(before);
  });

  it("liste « Bien démarrer » calculée sur les vraies données, réservée à la direction, masquable", async () => {
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, "camille@test.local"));
    const [m] = await db.select().from(schema.memberships).where(eq(schema.memberships.userId, u!.id));
    const ctx = (await loadAccessContext(u!.id, m!.organizationId))!;
    const g = await gettingStarted(ctx);
    expect(g.show).toBe(true);
    expect(g.done).toBe(0);
    expect(g.steps.every((s) => s.soon || s.href?.startsWith("/"))).toBe(true);
    await createSupplier(ctx, { name: "Metro" });
    expect((await gettingStarted(ctx)).steps.find((s) => s.key === "fournisseur")!.done).toBe(true);
    expect((await gettingStarted(P.ctx)).show).toBe(false);
    await expect(gettingStarted({ ...ctx, role: "staff" })).rejects.toBeInstanceOf(PermissionDeniedError);
    await dismissGettingStarted(ctx);
    expect((await gettingStarted(ctx)).show).toBe(false);
  });
});

describe("inscriptions jamais confirmées (C12-067)", () => {
  const compte = async (email: string) => {
    const [row] = await db
      .select({ u: schema.users, org: schema.organizations.name, orgId: schema.organizations.id })
      .from(schema.users)
      .innerJoin(schema.memberships, eq(schema.memberships.userId, schema.users.id))
      .innerJoin(schema.organizations, eq(schema.organizations.id, schema.memberships.organizationId))
      .where(eq(schema.users.id, ids.get(email)!));
    return row!;
  };
  const ids = new Map<string, string>();
  const inscrit = async (email: string, companyName: string) => {
    expect(await registerRestaurant(input(email, { companyName }), META, guard())).toMatchObject({ ok: true });
    const [u] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email));
    ids.set(email, u!.id);
    // Inscrit depuis huit jours sans confirmer.
    await db
      .update(schema.users)
      .set({ createdAt: new Date(Date.now() - 8 * 86_400_000) })
      .where(eq(schema.users.id, u!.id));
  };

  it("le lien se renvoie, puis le compte jamais confirmé est effacé et son adresse redevient libre", async () => {
    await inscrit("oublie@test.local", "Oublié SAS");
    const { orgId } = await compte("oublie@test.local");
    // Fiche remplie depuis le SIRET : tout doit partir avec le compte (C14-131).
    await db
      .update(schema.companies)
      .set({ siren: "123456789", hrSettings: { representativeName: "Camille Essai" } })
      .where(eq(schema.companies.organizationId, orgId));
    await db
      .update(schema.establishments)
      .set({ addressLine: "1 rue Fictive", contactEmail: "contact@test.local", contactPhone: "0100000000" })
      .where(eq(schema.establishments.organizationId, orgId));
    const avant = await outboxTo("oublie@test.local");
    expect(await resendVerification("oublie@test.local", META)).toMatchObject({ ok: true, sent: true });
    expect(await outboxTo("oublie@test.local")).toBe(avant + 1);
    expect(await resendVerification("inconnu@test.local", META)).toEqual({ ok: true, sent: false });

    expect(await purgeUnverifiedSignups()).toBe(1);
    const c = await compte("oublie@test.local");
    expect(c.u.disabledAt).not.toBeNull();
    expect(c.u.email).not.toContain("oublie");
    expect(c.org).not.toBe("Oublié SAS");
    const [societe] = await db.select().from(schema.companies).where(eq(schema.companies.organizationId, orgId));
    expect(societe).toMatchObject({ legalName: PURGED_SIGNUP_NAME, siren: null, hrSettings: null });
    const [resto] = await db
      .select()
      .from(schema.establishments)
      .where(eq(schema.establishments.organizationId, orgId));
    expect(resto).toMatchObject({ name: PURGED_SIGNUP_NAME, city: null, addressLine: null, contactEmail: null });
    expect(resto!.contactPhone).toBeNull();
    expect(await purgeUnverifiedSignups()).toBe(0);
    expect(await registerRestaurant(input("oublie@test.local"), META, guard())).toMatchObject({ ok: true });
  });

  it("renvois demandés ensemble : la limite par compte tient (C13-128)", async () => {
    await registerRestaurant(input("rafale@test.local"), META, guard());
    const deja = await outboxTo("rafale@test.local");
    await Promise.all(Array.from({ length: 6 }, () => resendVerification("rafale@test.local", META)));
    expect(deja).toBe(1);
    expect(await outboxTo("rafale@test.local")).toBe(SIGNUP_LIMITS.verifyPerUserHour);
  });

  it("adresse confirmée pendant le nettoyage : le compte, le restaurant et les sessions restent intacts", async () => {
    await inscrit("tardif@test.local", "Tardif SAS");
    const { u, orgId } = await compte("tardif@test.local");
    let nettoyage: Promise<number> | null = null;
    await db.transaction(async (tx) => {
      await tx.update(schema.users).set({ emailVerificationPending: false }).where(eq(schema.users.id, u.id));
      nettoyage = purgeUnverifiedSignups();
      await new Promise((r) => setTimeout(r, 300));
    });
    expect(await nettoyage!).toBe(0);
    const c = await compte("tardif@test.local");
    expect(c).toMatchObject({ org: "Tardif SAS", orgId });
    expect(c.u).toMatchObject({ email: "tardif@test.local", disabledAt: null });
  });

  it("confirmation pendant que le compte est tenu par le nettoyage : elle attend, sans blocage (C12-074)", async () => {
    await inscrit("croise@test.local", "Croisé SAS");
    const { u } = await compte("croise@test.local");
    const token = await linkToken("croise@test.local");
    let confirmation: Promise<PromiseSettledResult<unknown>[]> | null = null;
    await db.transaction(async (tx) => {
      await tx.select().from(schema.users).where(eq(schema.users.id, u.id)).for("update");
      confirmation = Promise.allSettled([confirmSignupEmail(token, PW, META)]);
      await new Promise((r) => setTimeout(r, 1000));
      await tx
        .update(schema.accountInvites)
        .set({ createdAt: new Date() })
        .where(eq(schema.accountInvites.userId, u.id));
    });
    expect((await confirmation!)[0]).toMatchObject({ status: "fulfilled", value: { ok: true } });
  });
});

describe("adresse mal tapée à l'inscription, aidée par ALTAIR (C14-262)", () => {
  it("adresse corrigée : le lien repart à la bonne adresse, l'ancienne ne reçoit rien, et la personne confirme", async () => {
    await registerRestaurant(input("camile.faute@test.local"), META, guard());
    const pending = await searchAccounts(P.userId, { filter: "non-confirmes", q: "camile.faute" });
    expect(pending.items).toMatchObject([{ email: "camile.faute@test.local", unconfirmed: true }]);
    expect(pending.counts["non-confirmes"]).toBe(1);
    const id = pending.items[0]!.id;
    const oldToken = await linkToken("camile.faute@test.local");
    // Renvoi demandé sans corriger : même adresse, l'ancien lien cesse de marcher.
    expect(await resendVerificationByAltair(P.userId, id, META)).toEqual({ sent: true, mailOrganizationId: P.org.id });
    expect(await confirmSignupEmail(oldToken, PW, META)).toEqual({ ok: false, reason: "invalid" });
    const r = await correctAccountEmail(
      P.userId,
      id,
      { email: "camille.juste@test.local", reason: "la personne, au téléphone" },
      META,
    );
    expect(r).toEqual({ email: "camille.juste@test.local", mailOrganizationId: P.org.id, confirmation: true });
    // Peut-être la boîte d'un inconnu : plus aucun e-mail pour elle.
    expect(await outboxTo("camile.faute@test.local")).toBe(0);
    expect(await confirmSignupEmail(await linkToken("camille.juste@test.local"), PW, META)).toEqual({
      ok: true,
      email: "camille.juste@test.local",
    });
    expect((await searchAccounts(P.userId, { q: "camille.juste" })).items).toMatchObject([{ unconfirmed: false }]);
    await expect(resendVerificationByAltair(P.userId, id, META)).rejects.toThrow(/déjà confirmée/);
    await expect(resendVerificationByAltair(id, id, META)).rejects.toThrow();
  });
});
