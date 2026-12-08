import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { hashPassword, isThrottled, login, recordFailure } from "@/lib/services/auth";
import { loadAccessContext } from "@/lib/services/access";
import { requestPasswordReset } from "@/lib/services/password-reset";
import { EXISTING_MESSAGE, SIGNUP_LIMITS, checkStamp, formStamp, registerRestaurant, signupAvailability } from "@/lib/services/signup";
import { dismissGettingStarted, gettingStarted } from "@/lib/services/getting-started";
import { listEstablishments } from "@/lib/services/structure";
import { createSupplier } from "@/lib/services/purchases";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Inscription publique depuis v0.201 (décision du porteur du 05/12/2026) : compte créé et activé tout de suite,
 * sans e-mail de confirmation ni lien.
 */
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
const outboxTo = async (to: string) => (await db.select({ n: sql<number>`count(*)::int` }).from(schema.emailOutbox).where(eq(schema.emailOutbox.toEmail, to)))[0]!.n;

let P: Awaited<ReturnType<typeof makeTenant>>;

beforeAll(async () => {
  await resetTestDatabase();
  P = await makeTenant("Plateforme");
});
afterAll(async () => { await pool.end(); });

describe("inscription : disponibilité", () => {
  it("ouverte sans boîte d'envoi (plus d'e-mail de confirmation)", async () => {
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

describe("inscription : création et activation immédiate", () => {
  let orgId = "";
  it("crée une organisation isolée, la société, l'établissement, le compte propriétaire activé et l'audit ; aucun e-mail", async () => {
    const r = await registerRestaurant(input("  Camille@Test.local "), META, guard());
    expect(r).toMatchObject({ ok: true, outcome: "created", email: "camille@test.local" });
    orgId = (r as { organizationId: string }).organizationId;
    const [org] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, orgId));
    expect(org).toMatchObject({ name: "SAS Le Petit Zinc", isDemo: false, createdVia: "inscription", modulePacks: ["haccp", "rh", "achats", "marketing"], requireMfa: false });
    expect(org!.slug).toMatch(/^sas-le-petit-zinc-[0-9a-f]{6}$/);
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, "camille@test.local"));
    expect(u).toMatchObject({ displayName: "Camille Durand", emailVerificationPending: false, createdByOrganizationId: orgId });
    const ms = await db.select().from(schema.memberships).where(eq(schema.memberships.userId, u!.id));
    expect(ms).toHaveLength(1);
    expect(ms[0]).toMatchObject({ organizationId: orgId, role: "owner", allEstablishments: true });
    const ctx = (await loadAccessContext(u!.id, orgId))!;
    expect((await listEstablishments(ctx)).map((x) => [x.e.name, x.e.city])).toEqual([["Le Petit Zinc", "Lyon"]]);
    const actions = (await db.select({ a: schema.auditLog.action }).from(schema.auditLog).where(eq(schema.auditLog.organizationId, orgId))).map((x) => x.a).sort();
    expect(actions).toEqual(["auth.signup", "company.create", "establishment.create", "organization.create"]);
    expect(await outboxTo("camille@test.local")).toBe(0);
    expect(await db.select().from(schema.accountInvites).where(eq(schema.accountInvites.userId, u!.id))).toHaveLength(0);
    // L'organisation de la plateforme ne voit rien de la nouvelle organisation.
    expect((await listEstablishments(P.ctx)).length).toBe(0);
  });

  it("connexion possible tout de suite avec le mot de passe choisi", async () => {
    expect((await login("camille@test.local", PW, META)).ok).toBe(true);
    expect((await login("camille@test.local", "MauvaisMotDePasse-1", META)).ok).toBe(false);
  });

  it("les modules choisis à l'inscription sont enregistrés sur l'organisation", async () => {
    const r = await registerRestaurant(input("packs@test.local", { modulePacks: ["rh", "haccp"] }), META, guard());
    expect(r).toMatchObject({ ok: true, outcome: "created" });
    const [org] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, (r as { organizationId: string }).organizationId));
    expect(org!.modulePacks).toEqual(["haccp", "rh"]);
    expect(await registerRestaurant(input("aucun@test.local", { modulePacks: [] }), META, guard())).toMatchObject({ ok: false });
  });
});

describe("inscription : adresse déjà utilisée", () => {
  it("compte actif : refusé avec un message clair, rien n'est créé ni modifié", async () => {
    const orgsBefore = (await db.select({ n: sql<number>`count(*)::int` }).from(schema.organizations))[0]!.n;
    const r = await registerRestaurant(input("Camille@test.local", { companyName: "Usurpateur", password: "Usurpateur-2026" }), META, guard());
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

  it("inscription d'avant v0.201 jamais confirmée : reprise par la nouvelle et activée", async () => {
    const [org] = await db.insert(schema.organizations).values({ name: "Ancienne", slug: "ancienne-0001", createdVia: "inscription", requireMfa: true }).returning();
    const [u] = await db.insert(schema.users).values({ email: "ancien@test.local", displayName: "Ancien", passwordHash: await hashPassword("Ancien-2026"), emailVerificationPending: true, createdByOrganizationId: org!.id }).returning();
    await db.insert(schema.memberships).values({ userId: u!.id, organizationId: org!.id, role: "owner", allEstablishments: true });
    await db.insert(schema.companies).values({ organizationId: org!.id, legalName: "Ancienne" });
    const r = await registerRestaurant(input("ancien@test.local", { companyName: "Nouvelle", modulePacks: ["achats"] }), META, guard());
    expect(r).toMatchObject({ ok: true, outcome: "created", organizationId: org!.id });
    const [o] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, org!.id));
    expect(o).toMatchObject({ name: "Nouvelle", modulePacks: ["achats"], requireMfa: false });
    expect((await login("ancien@test.local", PW, META)).ok).toBe(true);
    expect((await login("ancien@test.local", "Ancien-2026", META)).ok).toBe(false);
  });

  it("compte d'avant v0.201 encore en attente : activé à sa première connexion réussie", async () => {
    const T = await makeTenant("Attente");
    await db.update(schema.users).set({ emailVerificationPending: true }).where(eq(schema.users.id, T.userId));
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, T.userId));
    expect((await login(u!.email, "MotDePasseTest-123", META)).ok).toBe(true);
    const [after] = await db.select().from(schema.users).where(eq(schema.users.id, T.userId));
    expect(after!.emailVerificationPending).toBe(false);
  });
});

describe("inscription : protections contre les abus", () => {
  it("champ piège rempli : rien n'est créé", async () => {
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
    expect(checkStamp(formStamp(Date.now() - 10_000, "203.0.113.50"), Date.now(), "203.0.113.51")).toBe("expired");
    const r2 = await registerRestaurant(input("rapide@test.local"), META, { stamp: "", honeypot: "" });
    expect((r2 as { error: string }).error).toMatch(/rechargez/);
  });

  it("champs obligatoires, longueurs maximales, conditions acceptées et règles du mot de passe", async () => {
    const err = async (extra: Record<string, unknown>) => ((await registerRestaurant(input("champs@test.local", extra), META, guard())) as { error?: string }).error;
    expect(await err({ companyName: "x".repeat(121) })).toMatch(/120 caractères/);
    expect(await err({ city: "" })).toMatch(/Ville obligatoire/);
    expect(await err({ email: `${"a".repeat(195)}@test.local` })).toMatch(/trop longue/);
    expect(await err({ acceptTerms: false })).toMatch(/conditions d'utilisation/);
    expect(await err({ password: "court" })).toMatch(/6 caractères/);
    expect(await db.select().from(schema.users).where(eq(schema.users.email, "champs@test.local"))).toHaveLength(0);
  });

  it("au plus 5 inscriptions par heure depuis une même adresse IP", async () => {
    for (let i = 0; i < SIGNUP_LIMITS.perIpHour; i++) {
      expect(await registerRestaurant(input(`ip${i}@test.local`, { companyName: `IP ${i}` }), META, guard())).toMatchObject({ ok: true });
    }
    const r = await registerRestaurant(input("ip-trop@test.local"), META, guard());
    expect((r as { error: string }).error).toMatch(/Trop de demandes/);
    expect(await db.select().from(schema.users).where(eq(schema.users.email, "ip-trop@test.local"))).toHaveLength(0);
    expect(await isThrottled(META.ip)).toBe(false);
    for (let i = 0; i < 20; i++) await recordFailure(META.ip, "login");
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
