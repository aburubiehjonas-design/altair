import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createSession, login } from "@/lib/services/core/auth";
import { listUserOrganizations, loadAccessContext } from "@/lib/services/core/access";
import {
  PlatformAccessError,
  PlatformActionError,
  blockedBySuspension,
  isPlatformAdmin,
  listPlatformMailboxes,
  listPlatformOrganizations,
  platformMailState,
  reactivateOrganization,
  setPlatformMailOrganization,
  setSignupOpen,
  signupChangedOn,
  suspendOrganization,
} from "@/lib/services/platform/platform";
import { seal } from "@/lib/auth/secret-box";
import { getPlatformSettings } from "@/lib/services/platform/platform-settings";
import { activeMailConfig, enqueueMail } from "@/lib/services/core/mail";
import { deliverOutbox } from "@/lib/services/core/mail-envoi";
import { adminJournal } from "@/lib/services/platform/admin-journal";
import { signupAvailability } from "@/lib/services/account/signup";
import { makeTenant, resetTestDatabase } from "./helpers";

const PW = "MotDePasseTest-123";
const META = { ip: "203.0.113.7", userAgent: "vitest" };
const emailOf = async (userId: string) =>
  (await db.select({ e: schema.users.email }).from(schema.users).where(eq(schema.users.id, userId)))[0]!.e;

let A: Awaited<ReturnType<typeof makeTenant>>;
let R: Awaited<ReturnType<typeof makeTenant>>;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("TEST");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, A.org.id));
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, A.userId));
  R = await makeTenant("Restaurant");
});
afterAll(async () => {
  await pool.end();
});

describe("console de la plateforme : accès", () => {
  it("un compte qui n'est pas administrateur de la plateforme est refusé partout, même propriétaire de son organisation", async () => {
    expect(await isPlatformAdmin(R.userId)).toBe(false);
    expect(await isPlatformAdmin("pas-un-uuid")).toBe(false);
    expect(await isPlatformAdmin(null)).toBe(false);
    await expect(listPlatformOrganizations(R.userId)).rejects.toBeInstanceOf(PlatformAccessError);
    await expect(setSignupOpen(R.userId, false)).rejects.toBeInstanceOf(PlatformAccessError);
    await expect(suspendOrganization(R.userId, A.org.id)).rejects.toBeInstanceOf(PlatformAccessError);
    await expect(reactivateOrganization(R.userId, A.org.id)).rejects.toBeInstanceOf(PlatformAccessError);
    expect((await getPlatformSettings()).signupOpen).toBe(true);
  });

  it("un administrateur désactivé perd l'accès", async () => {
    await db.update(schema.users).set({ disabledAt: new Date() }).where(eq(schema.users.id, A.userId));
    await expect(listPlatformOrganizations(A.userId)).rejects.toBeInstanceOf(PlatformAccessError);
    await db.update(schema.users).set({ disabledAt: null }).where(eq(schema.users.id, A.userId));
  });

  it("la liste ne contient que des informations de compte (aucune donnée métier)", async () => {
    const [demo] = await db
      .insert(schema.organizations)
      .values({ name: "Démo", slug: "demo-plateforme", isDemo: true })
      .returning();
    const list = await listPlatformOrganizations(A.userId);
    expect(Object.keys(list[0]!).sort()).toEqual([
      "activeMembers",
      "cities",
      "closureRequestedAt",
      "createdAt",
      "createdVia",
      "emailVerified",
      "establishments",
      "groups",
      "hasActiveOwner",
      "hasPlatformAdmin",
      "id",
      "kind",
      "lastLoginAt",
      "modulePacks",
      "name",
      "ownerEmail",
      "ownerUnconfirmed",
      "suspendedAt",
    ]);
    const by = new Map(list.map((o) => [o.id, o]));
    expect(by.get(A.org.id)).toMatchObject({
      kind: "test",
      activeMembers: 1,
      hasPlatformAdmin: true,
      emailVerified: null,
    });
    expect(by.get(R.org.id)).toMatchObject({
      kind: "production",
      activeMembers: 1,
      hasPlatformAdmin: false,
      establishments: 0,
      suspendedAt: null,
    });
    expect(by.get(demo!.id)).toMatchObject({ kind: "demo", activeMembers: 0, lastLoginAt: null });
    await db.delete(schema.organizations).where(eq(schema.organizations.id, demo!.id));
  });

  it("sans propriétaire actif, « Se connecter » n'est pas proposé (C14-068)", async () => {
    const one = async () => (await listPlatformOrganizations(A.userId)).find((o) => o.id === R.org.id)!;
    expect((await one()).hasActiveOwner).toBe(true);
    await db.update(schema.users).set({ disabledAt: new Date() }).where(eq(schema.users.id, R.userId));
    expect((await one()).hasActiveOwner).toBe(false);
    await db.update(schema.users).set({ disabledAt: null }).where(eq(schema.users.id, R.userId));
    // Le propriétaire est un administrateur ALTAIR : son compte ne s'ouvre jamais en assistance.
    expect((await listPlatformOrganizations(A.userId)).find((o) => o.id === A.org.id)!.hasActiveOwner).toBe(false);
  });

  it("inscription publique : adresse confirmée ou non", async () => {
    await db
      .update(schema.organizations)
      .set({ createdVia: "inscription" })
      .where(eq(schema.organizations.id, R.org.id));
    await db.update(schema.users).set({ emailVerificationPending: true }).where(eq(schema.users.id, R.userId));
    expect((await listPlatformOrganizations(A.userId)).find((o) => o.id === R.org.id)?.emailVerified).toBe(false);
    await db.update(schema.users).set({ emailVerificationPending: false }).where(eq(schema.users.id, R.userId));
    expect((await listPlatformOrganizations(A.userId)).find((o) => o.id === R.org.id)?.emailVerified).toBe(true);
  });
});

describe("inscriptions ouvertes ou fermées", () => {
  it("l'interrupteur ferme puis rouvre l'inscription publique, avec le journal d'audit", async () => {
    await setSignupOpen(A.userId, false, { ip: META.ip });
    expect((await getPlatformSettings()).signupOpen).toBe(false);
    expect(await signupAvailability()).toEqual({ open: false, reason: "closed" });
    await setSignupOpen(A.userId, true, { ip: META.ip });
    expect((await getPlatformSettings()).signupOpen).toBe(true);
    // Déjà ouvertes (autre onglet) : aucune ligne de journal de plus (C14-090).
    expect(await setSignupOpen(A.userId, true, { ip: META.ip })).toEqual({ signupOpen: true, changed: false });
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.userId, A.userId));
    expect(audit.filter((x) => x.action === "platform.signup_open")).toHaveLength(1);
    expect(audit.map((x) => x.action)).toEqual(
      expect.arrayContaining(["platform.signup_close", "platform.signup_open"]),
    );
  });
});

describe("suspension d'une organisation", () => {
  it("bloque la connexion avec un message, ferme les sessions et l'accès, puis la réactivation rétablit tout", async () => {
    const email = await emailOf(R.userId);
    expect((await login(email, PW, META)).ok).toBe(true);
    const sess = await createSession(R.userId, META);
    expect(sess.ok).toBe(true);

    const r = await suspendOrganization(A.userId, R.org.id, { ip: META.ip });
    expect(r).toEqual({ suspended: true, changed: true, emailed: 0 });
    expect(await suspendOrganization(A.userId, R.org.id)).toEqual({ suspended: true, changed: false, emailed: 0 });

    expect(await login(email, PW, META)).toEqual({ ok: false, reason: "suspended" });
    expect(await login(email, "mauvais-mot-de-passe-1", META)).toEqual({ ok: false, reason: "invalid" });
    expect(await db.select().from(schema.sessions).where(eq(schema.sessions.userId, R.userId))).toHaveLength(0);
    expect(await loadAccessContext(R.userId, R.org.id)).toBeNull();
    expect(await listUserOrganizations(R.userId)).toHaveLength(0);
    expect(await blockedBySuspension(R.userId)).toBe(true);

    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.action, "platform.organization_suspend"), eq(schema.auditLog.organizationId, R.org.id)),
      );
    expect(audit).toMatchObject({ userId: A.userId, entityId: R.org.id, ip: META.ip });

    // C07-185 : les paiements faits pendant la suspension seront classés sans e-mail aux fournisseurs.
    const avis = schema.supplierPaymentNoticeSettings;
    const ancien = "00000000-0000-4000-8000-000000000001";
    await db
      .insert(avis)
      .values({ organizationId: R.org.id, enabled: true, baselineEstablishments: [ancien] })
      .onConflictDoUpdate({ target: avis.organizationId, set: { baselineEstablishments: [ancien] } });
    expect(await reactivateOrganization(A.userId, R.org.id)).toEqual({ suspended: false, changed: true });
    expect((await login(email, PW, META)).ok).toBe(true);
    const [reprise] = await db.select().from(avis).where(eq(avis.organizationId, R.org.id));
    expect(reprise!.baselineEstablishments).toEqual([]);
    expect(await loadAccessContext(R.userId, R.org.id)).not.toBeNull();
    const [re] = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.action, "platform.organization_reactivate"),
          eq(schema.auditLog.organizationId, R.org.id),
        ),
      );
    expect(re).toBeDefined();
  });

  it("organisation suspendue : aucun e-mail mis en file ni envoyé depuis sa boîte, jusqu'à la réactivation", async () => {
    const G = await makeTenant("Gmail suspendu");
    await db.insert(schema.integrationConnections).values({
      organizationId: G.org.id,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "g@example.com", senderName: "G", appUrl: "https://altair.example" },
    });
    const [queued] = await db
      .insert(schema.emailOutbox)
      .values({ organizationId: G.org.id, kind: "campagne", toEmail: "client@test.local", subject: "s", text: "t" })
      .returning();
    await suspendOrganization(A.userId, G.org.id);
    expect(await activeMailConfig(G.org.id)).toBeNull();
    expect(await enqueueMail(db, G.org.id, { kind: "campagne", to: "autre@test.local", subject: "s", text: "t" })).toBe(
      false,
    );
    expect(await deliverOutbox(G.org.id)).toEqual({ sent: 0, failed: 0 });
    expect((await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.id, queued!.id)))[0]).toMatchObject({
      status: "en_attente",
      attempts: 0,
    });
    await reactivateOrganization(A.userId, G.org.id);
    expect(await activeMailConfig(G.org.id)).not.toBeNull();
  });

  it("prévenir le propriétaire : l'annonce part vraiment, seule, et jamais après la réactivation (C14-049)", async () => {
    const G = await makeTenant("Auberge");
    const O = schema.emailOutbox;
    await db.insert(schema.integrationConnections).values({
      organizationId: G.org.id,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "g@example.com", senderName: "G", appUrl: "https://altair.example" },
    });
    await db
      .insert(O)
      .values({ organizationId: G.org.id, kind: "campagne", toEmail: "client@test.local", subject: "s", text: "t" });
    const states = async () =>
      Object.fromEntries(
        (await db.select().from(O).where(eq(O.organizationId, G.org.id)).orderBy(O.createdAt)).map((m) => [
          m.kind,
          m.status,
        ]),
      );
    let queued = "";
    const r = await suspendOrganization(A.userId, G.org.id, {
      ip: null,
      notify: true,
      onMailQueued: (id) => void (queued = id),
    });
    expect(r.emailed).toBe(1);
    expect(queued).toBe(G.org.id);
    // Ce que fait le site juste après la réponse (deliverAfterResponse).
    expect(await deliverOutbox(G.org.id)).toEqual({ sent: 1, failed: 0 });
    expect(await states()).toEqual({ campagne: "en_attente", suspension: "envoye" });
    // Annonce pas encore partie quand le client est réactivé : elle ne part plus, le reste de la file reprend.
    await db.update(O).set({ status: "en_attente" }).where(eq(O.kind, "suspension"));
    await reactivateOrganization(A.userId, G.org.id);
    expect(await states()).toEqual({ campagne: "en_attente", suspension: "echec" });
    expect(await deliverOutbox(G.org.id)).toEqual({ sent: 1, failed: 0 });
    expect(await states()).toEqual({ campagne: "envoye", suspension: "echec" });
  });

  it("contact du client : un propriétaire encore actif passe avant un propriétaire désactivé (C14-052)", async () => {
    const K = await makeTenant("Kiosque");
    const N = await makeTenant("Relais");
    await db.insert(schema.memberships).values({ userId: N.userId, organizationId: K.org.id, role: "owner" });
    const email = async () => (await listPlatformOrganizations(A.userId)).find((o) => o.id === K.org.id)!.ownerEmail;
    expect(await email()).toMatch(/^kiosque-/);
    await db.update(schema.users).set({ disabledAt: new Date() }).where(eq(schema.users.id, K.userId));
    expect(await email()).toMatch(/^relais-/);
  });

  it("un compte membre d'une autre organisation active garde l'accès à celle-ci", async () => {
    const B = await makeTenant("Bistrot");
    await db.insert(schema.memberships).values({ userId: B.userId, organizationId: R.org.id, role: "manager" });
    await suspendOrganization(A.userId, R.org.id);
    expect(await blockedBySuspension(B.userId)).toBe(false);
    expect((await listUserOrganizations(B.userId)).map((o) => o.id)).toEqual([B.org.id]);
    expect(await loadAccessContext(B.userId, R.org.id)).toBeNull();
    await reactivateOrganization(A.userId, R.org.id);
  });

  it("refuse de suspendre une organisation dont un administrateur de la plateforme est membre, ou une organisation inconnue", async () => {
    await expect(suspendOrganization(A.userId, A.org.id)).rejects.toBeInstanceOf(PlatformActionError);
    await expect(suspendOrganization(A.userId, "00000000-0000-4000-8000-000000000000")).rejects.toBeInstanceOf(
      PlatformActionError,
    );
    await expect(suspendOrganization(A.userId, "n'importe quoi")).rejects.toBeInstanceOf(PlatformActionError);
    expect(
      (await db.select().from(schema.organizations).where(eq(schema.organizations.id, A.org.id)))[0]?.suspendedAt,
    ).toBeNull();
  });
});

describe("boîte d'envoi de la plateforme", () => {
  const gmail = (organizationId: string, address: string) =>
    db.insert(schema.integrationConnections).values({
      organizationId,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address, senderName: "ALTAIR", appUrl: "https://altair.example" },
    });

  it("sans boîte choisie : la console le dit ; l'inscription est fermée (lien de confirmation par e-mail depuis v0.685)", async () => {
    expect(await platformMailState(A.userId)).toMatchObject({ organizationId: null, usable: false });
    expect(await signupAvailability()).toEqual({ open: false, reason: "mail" });
    expect(await listPlatformMailboxes(A.userId)).toEqual([
      expect.objectContaining({ organizationId: A.org.id, active: false, address: "" }),
    ]);
  });

  it("réservé aux administrateurs de la plateforme ; seule une organisation de test à la boîte connectée peut être choisie", async () => {
    await expect(setPlatformMailOrganization(R.userId, A.org.id)).rejects.toBeInstanceOf(PlatformAccessError);
    await expect(listPlatformMailboxes(R.userId)).rejects.toBeInstanceOf(PlatformAccessError);
    await expect(platformMailState(R.userId)).rejects.toBeInstanceOf(PlatformAccessError);
    // Boîte de test pas encore connectée.
    await expect(setPlatformMailOrganization(A.userId, A.org.id)).rejects.toThrow(/pas connectée/);
    // Organisation de restaurant (pas de test), même avec une boîte connectée : refusée.
    await gmail(R.org.id, "resto.prod@example.com");
    await expect(setPlatformMailOrganization(A.userId, R.org.id)).rejects.toThrow(/organisation de test/);
    await expect(setPlatformMailOrganization(A.userId, "n'importe quoi")).rejects.toBeInstanceOf(PlatformActionError);
    expect((await getPlatformSettings()).mailOrganizationId).toBeNull();
    expect(await listPlatformMailboxes(A.userId)).toHaveLength(1);

    await gmail(A.org.id, "altair.exploitant@example.com");
    expect(await listPlatformMailboxes(A.userId)).toEqual([
      expect.objectContaining({ organizationId: A.org.id, active: true, address: "altair.exploitant@example.com" }),
    ]);
    expect(await setPlatformMailOrganization(A.userId, A.org.id, { ip: META.ip })).toEqual({
      mailOrganizationId: A.org.id,
      changed: true,
    });
    expect(await setPlatformMailOrganization(A.userId, A.org.id)).toEqual({
      mailOrganizationId: A.org.id,
      changed: false,
    });
    expect(await platformMailState(A.userId)).toMatchObject({
      organizationId: A.org.id,
      source: "reglage",
      isTest: true,
      usable: true,
      address: "altair.exploitant@example.com",
    });
    expect(await signupAvailability()).toEqual({ open: true });
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "platform.mail_organization"));
    expect(audit).toMatchObject({
      organizationId: A.org.id,
      userId: A.userId,
      ip: META.ip,
      after: { mailOrganizationId: A.org.id },
    });

    // Boîte coupée après coup : le choix reste enregistré, l'enregistrer à nouveau ne le retire pas (C14-073).
    await db
      .update(schema.integrationConnections)
      .set({ status: "error" })
      .where(eq(schema.integrationConnections.organizationId, A.org.id));
    expect((await listPlatformMailboxes(A.userId))[0]!.active).toBe(false);
    expect(await setPlatformMailOrganization(A.userId, A.org.id)).toMatchObject({ changed: false });
    expect((await getPlatformSettings()).mailOrganizationId).toBe(A.org.id);
    await db
      .update(schema.integrationConnections)
      .set({ status: "connected" })
      .where(eq(schema.integrationConnections.organizationId, A.org.id));

    // Date des inscriptions : celle du journal, que la boîte d'envoi ne change pas (C14-074).
    await setSignupOpen(A.userId, true);
    const at = await signupChangedOn(A.userId);
    await setPlatformMailOrganization(A.userId, null);
    expect(at).toBeInstanceOf(Date);
    expect(await signupChangedOn(A.userId)).toEqual(at);
    await expect(signupChangedOn(R.userId)).rejects.toBeInstanceOf(PlatformAccessError);
    await setPlatformMailOrganization(A.userId, A.org.id);

    // Retrait : l'inscription se ferme (aucun compte qui ne pourrait pas être confirmé).
    await setPlatformMailOrganization(A.userId, null);
    expect(await signupAvailability()).toEqual({ open: false, reason: "mail" });
    await setPlatformMailOrganization(A.userId, A.org.id);
    // Le journal nomme la boîte, au lieu d'une ligne muette (C14-101).
    const [line] = (await adminJournal(A.userId, { kind: "site" })).lines;
    expect([line!.label, line!.detail]).toEqual(["Boîte d'envoi d'ALTAIR changée", `Aucune → ${A.org.name}`]);
  });
});

describe("migration 0058 : société TEST et super-administrateur", () => {
  const sql = readFileSync(path.resolve(import.meta.dirname, "../../drizzle/0058_platform_admin.sql"), "utf8");
  const block = /DO \$\$[\s\S]*?END \$\$;/.exec(sql)?.[0];

  /** Exécute l'étape de données dans une transaction annulée à la fin : la base de test reste intacte. */
  async function inRollback(
    prepare: string[],
    run: number,
    check: (q: (text: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>) => Promise<void>,
  ) {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      for (const p of prepare) await c.query(p);
      for (let i = 0; i < run; i++) await c.query(block!);
      await check((text, values) => c.query(text, values as unknown[]));
    } finally {
      await c.query("ROLLBACK");
      c.release();
    }
  }

  it("la migration ne contient aucune adresse e-mail", () => {
    expect(block).toBeDefined();
    expect(sql).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/);
  });

  it("plusieurs organisations hors démonstration : rien n'est modifié", async () => {
    await inRollback(
      [
        `UPDATE organizations SET is_test = false, name = 'Ancien nom' WHERE id = '${A.org.id}'`,
        `UPDATE users SET platform_admin = false`,
      ],
      1,
      async (q) => {
        expect((await q("SELECT count(*)::int AS n FROM organizations WHERE is_test")).rows[0]!.n).toBe(0);
        expect((await q("SELECT count(*)::int AS n FROM users WHERE platform_admin")).rows[0]!.n).toBe(0);
      },
    );
  });

  it("une seule organisation hors démonstration : renommée TEST, marquée test, ses propriétaires deviennent administrateurs (rejouable)", async () => {
    const manager = await makeTenant("Second");
    await db.insert(schema.memberships).values({ userId: manager.userId, organizationId: R.org.id, role: "manager" });
    await inRollback(
      [
        `UPDATE organizations SET is_test = false, is_demo = true WHERE id <> '${R.org.id}'`,
        `UPDATE organizations SET created_via = NULL WHERE id = '${R.org.id}'`,
        `UPDATE users SET platform_admin = false`,
      ],
      2,
      async (q) => {
        const org = (await q("SELECT name, is_test, is_demo, slug FROM organizations WHERE id = $1", [R.org.id]))
          .rows[0]!;
        expect(org).toMatchObject({ name: "TEST", is_test: true, is_demo: false, slug: R.org.slug });
        const admins = (await q("SELECT id FROM users WHERE platform_admin")).rows.map((x) => x.id);
        expect(admins).toEqual([R.userId]);
        expect(
          (
            await q(
              "SELECT count(*)::int AS n FROM audit_log WHERE action = 'platform.test_organization' AND organization_id = $1",
              [R.org.id],
            )
          ).rows[0]!.n,
        ).toBe(1);
      },
    );
  });

  it("la société TEST a une boîte Gmail connectée : elle devient la boîte de la plateforme si aucune n'est choisie (rejouable)", async () => {
    const prepare = [
      `UPDATE organizations SET is_test = false, is_demo = true WHERE id <> '${R.org.id}'`,
      `UPDATE organizations SET created_via = NULL WHERE id = '${R.org.id}'`,
      `UPDATE users SET platform_admin = false`,
      `UPDATE platform_settings SET mail_organization_id = NULL`,
    ];
    await inRollback(prepare, 2, async (q) => {
      expect(
        (await q("SELECT mail_organization_id FROM platform_settings WHERE id = 1")).rows[0]!.mail_organization_id,
      ).toBe(R.org.id);
      expect(
        (
          await q(
            "SELECT count(*)::int AS n FROM audit_log WHERE action = 'platform.mail_organization' AND organization_id = $1 AND user_id IS NULL",
            [R.org.id],
          )
        ).rows[0]!.n,
      ).toBe(1);
    });
    // Une boîte déjà choisie n'est jamais remplacée.
    await inRollback(
      [...prepare.slice(0, 3), `UPDATE platform_settings SET mail_organization_id = '${A.org.id}'`],
      1,
      async (q) => {
        expect(
          (await q("SELECT mail_organization_id FROM platform_settings WHERE id = 1")).rows[0]!.mail_organization_id,
        ).toBe(A.org.id);
      },
    );
    // Boîte non connectée : rien n'est choisi.
    await inRollback(
      [...prepare, `UPDATE integration_connections SET status = 'error' WHERE organization_id = '${R.org.id}'`],
      1,
      async (q) => {
        expect(
          (await q("SELECT mail_organization_id FROM platform_settings WHERE id = 1")).rows[0]!.mail_organization_id,
        ).toBeNull();
      },
    );
  });

  it("la seule organisation vient de l'inscription publique : rien n'est modifié", async () => {
    await inRollback(
      [
        `UPDATE organizations SET is_test = false, is_demo = true WHERE id <> '${R.org.id}'`,
        `UPDATE organizations SET created_via = 'inscription' WHERE id = '${R.org.id}'`,
        `UPDATE users SET platform_admin = false`,
      ],
      1,
      async (q) => {
        expect((await q("SELECT name FROM organizations WHERE id = $1", [R.org.id])).rows[0]!.name).toBe("Restaurant");
        expect((await q("SELECT count(*)::int AS n FROM users WHERE platform_admin")).rows[0]!.n).toBe(0);
      },
    );
  });
});
