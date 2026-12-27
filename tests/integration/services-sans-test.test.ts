/**
 * Services qui n'avaient aucun test direct (audit du code C-20, lot 6, v0.488) : garde des mois clos, lecture des
 * articles, rôle « centrale d'achat », compte technique des appareils HACCP, changement de société, mots-clés des
 * réponses aux avis, photo de preuve, accueil « À faire ».
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import {
  PeriodClosedError,
  assertPeriodOpen,
  closedMonthsIn,
  monthBounds,
  monthLabel,
} from "@/lib/services/finance/period-guard";
import { listItemRefs, listTrackedItemNames } from "@/lib/services/purchasing/purchases-read";
import {
  platformPurchasingRole,
  subscriberIds,
  uniqueViolation,
} from "@/lib/services/platform/platform-catalog-common";
import { ensureDeviceUser } from "@/lib/services/haccp/haccp-access";
import {
  SessionOrganizationError,
  moveSessionToOrganization,
  organizationModulePacks,
} from "@/lib/services/account/session-organization";
import { replyKeywords } from "@/lib/services/marketing/reply-keywords";
import { MAX_PROOF_PHOTO, photoHeaders, proofPhoto } from "@/lib/services/haccp/photo-proof";
import { homeTodo } from "@/lib/services/steering/home-todo";
import { testPng } from "../fixtures/png";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let estA: string, estB: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Gardes");
  B = await makeTenant("Voisin");
  estA = (
    await createEstablishment(A.ctx, {
      companyId: (await createCompany(A.ctx, { legalName: "Gardes SAS" })).id,
      name: "Le Comptoir",
      city: "Lyon",
    })
  ).id;
  estB = (
    await createEstablishment(B.ctx, {
      companyId: (await createCompany(B.ctx, { legalName: "Voisin SAS" })).id,
      name: "Chez Voisin",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("garde des mois clos (period-guard)", () => {
  it("bornes et libellé d'un mois", () => {
    expect(monthBounds("2026-02")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(monthBounds("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(monthLabel("2026-11")).toBe("Novembre 2026");
  });

  it("refuse une écriture dans un mois clos, accepte le mois ouvert, isole les organisations", async () => {
    await db
      .insert(schema.periodCloses)
      .values({ organizationId: A.org.id, establishmentId: estA, month: "2026-10", snapshot: {}, closedBy: A.userId });
    expect(await closedMonthsIn(db, A.org.id, estA, "2026-09-15", "2026-11-02")).toEqual(["2026-10"]);
    expect(await closedMonthsIn(db, A.org.id, estA, "2026-11-30", "2026-09-01")).toEqual(["2026-10"]);
    await expect(assertPeriodOpen(db, A.org.id, estA, "2026-10-12")).rejects.toThrow(/Octobre 2026 est clôturé/);
    await expect(assertPeriodOpen(db, A.org.id, estA, "2026-11-12")).resolves.toBeUndefined();
    await expect(assertPeriodOpen(db, B.org.id, estB, "2026-10-12")).resolves.toBeUndefined();
    // Erreur du module appelant, pour que son écran affiche le message.
    class ModuleError extends Error {}
    await expect(
      assertPeriodOpen(db, A.org.id, estA, { from: "2026-10-01", to: "9999-12-31" }, (m) => new ModuleError(m)),
    ).rejects.toBeInstanceOf(ModuleError);
  });

  it("une date illisible est refusée, jamais considérée comme ouverte", async () => {
    await expect(closedMonthsIn(db, A.org.id, estA, "12/10/2026", "2026-10-30")).rejects.toBeInstanceOf(
      PeriodClosedError,
    );
  });
});

describe("articles connus (purchases-read)", () => {
  it("liste les articles actifs de l'organisation seulement, triés, et exige le droit de lecture", async () => {
    await db.insert(schema.purchaseItems).values([
      { organizationId: A.org.id, name: "Tomates", unit: "kg", category: "food" },
      { organizationId: A.org.id, name: "Beurre", unit: "kg", category: "food" },
      { organizationId: A.org.id, name: "Ancien article", unit: "kg", category: "other", archivedAt: new Date() },
      { organizationId: B.org.id, name: "Article du voisin", unit: "kg", category: "food" },
    ]);
    expect((await listTrackedItemNames(A.ctx)).map((i) => i.name)).toEqual(["Beurre", "Tomates"]);
    const refs = await listItemRefs(A.ctx);
    expect(refs.map((i) => i.name)).toEqual(["Beurre", "Tomates"]);
    expect(refs.every((r) => typeof r.id === "string")).toBe(true);
    await expect(listItemRefs({ ...A.ctx, role: "staff" })).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});

describe("centrale d'achat (platform-catalog-common)", () => {
  it("rôle relu en base : super-administrateur seul, compte désactivé, inconnu", async () => {
    expect(await platformPurchasingRole(A.userId)).toBeNull();
    // Ancien « responsable des achats » (platform_purchasing) : plus aucun droit sur la base (v0.603, AA-09).
    await db.update(schema.users).set({ platformPurchasing: true }).where(eq(schema.users.id, A.userId));
    expect(await platformPurchasingRole(A.userId)).toBeNull();
    await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, A.userId));
    expect(await platformPurchasingRole(A.userId)).toBe("admin");
    await db.update(schema.users).set({ disabledAt: new Date() }).where(eq(schema.users.id, A.userId));
    expect(await platformPurchasingRole(A.userId)).toBeNull();
    await db.update(schema.users).set({ disabledAt: null, platformAdmin: false }).where(eq(schema.users.id, A.userId));
    expect(await platformPurchasingRole("pas-un-uuid")).toBeNull();
    expect(await platformPurchasingRole(null)).toBeNull();
  });

  it("abonnés Achats : organisations avec le module, hors démonstration", async () => {
    await db
      .update(schema.organizations)
      .set({ modulePacks: ["achats"] })
      .where(eq(schema.organizations.id, A.org.id));
    await db
      .update(schema.organizations)
      .set({ modulePacks: ["achats"], isDemo: true })
      .where(eq(schema.organizations.id, B.org.id));
    expect(await subscriberIds(db)).toEqual([A.org.id]);
    await db.update(schema.organizations).set({ isDemo: false }).where(eq(schema.organizations.id, B.org.id));
  });

  it("reconnaît une violation d'unicité PostgreSQL", () => {
    // Reconnue au code de PostgreSQL, même enveloppée ; un texte qui y ressemble ne suffit pas (C03-336).
    expect(uniqueViolation(Object.assign(new Error("échec"), { cause: { code: "23505" } }))).toBe(true);
    expect(uniqueViolation(Object.assign(new Error("échec"), { code: "23505" }))).toBe(true);
    expect(uniqueViolation(new Error('duplicate key value violates unique constraint "x"'))).toBe(false);
    expect(uniqueViolation(new Error("timeout"))).toBe(false);
  });
});

describe("compte technique d'un appareil HACCP (haccp-access)", () => {
  it("crée un compte désactivé pour la connexion, puis le renomme, chaque fois au journal", async () => {
    const [dev] = await db
      .insert(schema.tabletDevices)
      .values({ organizationId: A.org.id, establishmentId: estA, mode: "haccp", name: "Cuisine", createdBy: A.userId })
      .returning();
    const userId = await ensureDeviceUser({
      id: dev!.id,
      name: "Cuisine",
      organizationId: A.org.id,
      serviceUserId: null,
    });
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
    expect(u?.displayName).toBe("Tablette HACCP · Cuisine");
    expect(u?.disabledAt).not.toBeNull();
    const [d] = await db
      .select({ s: schema.tabletDevices.serviceUserId })
      .from(schema.tabletDevices)
      .where(eq(schema.tabletDevices.id, dev!.id));
    expect(d?.s).toBe(userId);
    // Même nom : rien ne change ; nouveau nom : renommé et journalisé.
    expect(
      await ensureDeviceUser({ id: dev!.id, name: "Cuisine", organizationId: A.org.id, serviceUserId: userId }),
    ).toBe(userId);
    await ensureDeviceUser({ id: dev!.id, name: "Pâtisserie", organizationId: A.org.id, serviceUserId: userId });
    const actions = (
      await db
        .select({ a: schema.auditLog.action })
        .from(schema.auditLog)
        .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.entityId, dev!.id)))
    ).map((r) => r.a);
    expect(actions.sort()).toEqual(["tablet.service_user_create", "tablet.service_user_rename"]);
  });
});

describe("changement de société d'une session (session-organization)", () => {
  it("seulement vers une société dont la personne est membre, au journal", async () => {
    const sessionId = `test-${Date.now()}`;
    await db.insert(schema.sessions).values({
      id: sessionId,
      userId: A.userId,
      organizationId: A.org.id,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    await expect(
      moveSessionToOrganization({ sessionId, userId: A.userId, organizationId: B.org.id }),
    ).rejects.toBeInstanceOf(SessionOrganizationError);
    await db.insert(schema.memberships).values({ userId: A.userId, organizationId: B.org.id, role: "manager" });
    await moveSessionToOrganization({ sessionId, userId: A.userId, organizationId: B.org.id });
    const [s] = await db
      .select({ o: schema.sessions.organizationId })
      .from(schema.sessions)
      .where(eq(schema.sessions.id, sessionId));
    expect(s?.o).toBe(B.org.id);
    const [log] = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, B.org.id), eq(schema.auditLog.action, "session.switch_organization")),
      );
    expect(log?.userId).toBe(A.userId);
    expect(await organizationModulePacks(B.org.id)).toEqual(["achats"]);
    expect(await organizationModulePacks("00000000-0000-4000-8000-000000000000")).toBeNull();
  });
});

describe("mots-clés des réponses aux avis (reply-keywords)", () => {
  it("règle de la note d'abord, puis fiche Référencement, sinon suggestions locales sans mots interdits", async () => {
    expect(await replyKeywords(A.org.id, estA, ["bistrot lyonnais"], [], db)).toEqual(["bistrot lyonnais"]);
    const local = await replyKeywords(A.org.id, estA, undefined, [], db);
    expect(local).toContain("restaurant Lyon");
    expect(local.some((k) => /dimanche|groupe|où manger/.test(k))).toBe(false);
    await db.insert(schema.seoProfiles).values({
      organizationId: A.org.id,
      establishmentId: estA,
      keywords: ["brasserie Lyon", "  terrasse Lyon ", "pas cher Lyon"],
    });
    expect(await replyKeywords(A.org.id, estA, [], ["pas cher"], db)).toEqual(["brasserie Lyon", "terrasse Lyon"]);
    // La fiche d'une autre organisation n'est jamais lue.
    expect(await replyKeywords(B.org.id, estA, undefined, [], db)).toEqual([]);
  });
});

describe("photo de preuve (photo-proof)", () => {
  it("accepte une image reconnue par sa signature, refuse le reste", () => {
    expect(proofPhoto(null)).toBeNull();
    expect(proofPhoto(new Uint8Array())).toBeNull();
    expect(proofPhoto(testPng())?.mime).toBe("image/png");
    expect(() => proofPhoto(new TextEncoder().encode("%PDF-1.7 pas une image"))).toThrow(HaccpError);
    expect(() => proofPhoto(new Uint8Array(MAX_PROOF_PHOTO + 1), "La photo du ticket")).toThrow(
      "La photo du ticket est trop lourde",
    );
    expect(photoHeaders("image/png")).toMatchObject({
      "Content-Type": "image/png",
      "X-Content-Type-Options": "nosniff",
    });
  });
});

describe("accueil « À faire » (home-todo)", () => {
  it("rien à faire sans module coché, et une liste vide mais complète sur un compte neuf", async () => {
    const now = new Date("2026-12-16T09:00:00Z");
    const empty = await homeTodo(A.ctx, [], now);
    expect(empty).toEqual({
      // Compte neuf : aucun papier déposé, une seule ligne sans urgence (chantier 08, tour 31).
      tasks: [expect.objectContaining({ module: "administratif", level: "temps", action: "Déposer" })],
      byModule: { haccp: 0, rh: 0, achats: 0, marketing: 0, finance: 0, administratif: 1 },
      today: "2026-12-16",
      moment: expect.objectContaining({ code: "matin" }),
      sites: { read: expect.any(Number), total: expect.any(Number) },
      // Administratif ne dépend d'aucun module coché : ses échéances sont toujours lues.
      covered: ["administratif"],
      failed: [],
    });
    expect(empty.sites.read).toBe(Math.min(6, empty.sites.total));
    const all = await homeTodo(A.ctx, ["haccp", "rh", "achats", "marketing"], now);
    expect(all.today).toBe("2026-12-16");
    expect(all.tasks.every((t) => ["haccp", "rh", "achats", "marketing", "administratif"].includes(t.module))).toBe(
      true,
    );
    // Lecture seule : aucune action proposée.
    expect((await homeTodo({ ...A.ctx, role: "viewer" }, ["rh", "achats", "marketing"], now)).tasks).toEqual([]);
  });
});
