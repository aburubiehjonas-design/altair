import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PURGED_SIGNUP_NAME } from "@/lib/platform/client-filters";
import { and, eq, sql } from "drizzle-orm";
import type { PoolClient } from "pg";
import { db, pool, schema } from "@/lib/db/pool";
import { createSession, getSession } from "@/lib/services/core/auth";
import {
  PlatformAccessError,
  PlatformActionError,
  listPlatformOrganizations,
  suspendOrganization,
  reactivateOrganization,
} from "@/lib/services/platform/platform";
import {
  cancelClientDeletion,
  clientDeletionPreview,
  deleteClient,
  deleteClientNow,
  endAssistance,
  assistanceHistory,
  getPlatformClient,
  renameClient,
  setEstablishmentStyle,
  startAssistance,
} from "@/lib/services/platform/platform-admin";
import { populateDemoOrganization } from "@/lib/demo/build";
import { closeDueAccounts, runAccountClosures } from "@/lib/services/account/account-closure";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const META = { ip: "203.0.113.9", userAgent: "vitest", reason: "Demande du restaurant" };
const auditCount = async (orgId: string) =>
  Number(
    (
      (await db.execute(sql`SELECT count(*)::int AS n FROM audit_log WHERE organization_id = ${orgId}`)).rows[0] as {
        n: number;
      }
    ).n,
  );
let A: Awaited<ReturnType<typeof makeTenant>>;
let R: Awaited<ReturnType<typeof makeTenant>>;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("TEST");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, A.org.id));
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, A.userId));
  R = await makeTenant("Bistrot");
});
afterAll(async () => {
  await pool.end();
});

describe("espace administrateur : fiche client", () => {
  it("réservée à l'administrateur ALTAIR", async () => {
    await expect(getPlatformClient(R.userId, A.org.id)).rejects.toBeInstanceOf(PlatformAccessError);
    await expect(startAssistance(R.userId, A.org.id, META)).rejects.toBeInstanceOf(PlatformAccessError);
    await expect(deleteClient(R.userId, { organizationId: A.org.id, confirmName: "TEST" })).rejects.toBeInstanceOf(
      PlatformAccessError,
    );
  });

  it("montre sociétés, établissements et comptes", async () => {
    const c = await getPlatformClient(A.userId, R.org.id);
    expect(c).toMatchObject({ id: R.org.id, name: "Bistrot", companies: [], establishments: [] });
    expect(c.members).toEqual([expect.objectContaining({ userId: R.userId, role: "owner", platformAdmin: false })]);
    await expect(getPlatformClient(A.userId, "pas-un-uuid")).rejects.toBeInstanceOf(PlatformActionError);
  });
});

describe("renommer un client", () => {
  it("la société de l'administrateur devient « ALTAIR », journalisé ; refusé hors administrateur et nom trop court", async () => {
    await expect(renameClient(R.userId, { organizationId: A.org.id, name: "ALTAIR" })).rejects.toBeInstanceOf(
      PlatformAccessError,
    );
    await expect(renameClient(A.userId, { organizationId: A.org.id, name: " A " })).rejects.toThrow(/entre 2 et 80/);
    // Nom des inscriptions effacées, masquées des listes : un client ainsi renommé disparaîtrait (C14-028).
    await expect(renameClient(A.userId, { organizationId: R.org.id, name: PURGED_SIGNUP_NAME })).rejects.toThrow(
      /réservé/,
    );
    expect(await renameClient(A.userId, { organizationId: A.org.id, name: "  ALTAIR " }, META)).toEqual({
      changed: true,
    });
    expect(await renameClient(A.userId, { organizationId: A.org.id, name: "ALTAIR" }, META)).toEqual({
      changed: false,
    });
    const [o] = await db
      .select({ name: schema.organizations.name, slug: schema.organizations.slug })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, A.org.id));
    expect(o).toEqual({ name: "ALTAIR", slug: A.org.slug });
    const log = await db
      .select({ before: schema.auditLog.before, after: schema.auditLog.after })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "platform.client_rename")));
    expect(log).toEqual([{ before: { name: "TEST" }, after: { name: "ALTAIR" } }]);
  });
});

describe("type de restaurant choisi par l'administration", () => {
  it("réservé à l'administrateur, type connu seulement, journalisé une seule fois chez le client", async () => {
    const o = await makeTenant("Brasserie du test");
    const co = await createCompany(o.ctx, { legalName: "Test SARL" });
    const e = await createEstablishment(o.ctx, { companyId: co.id, name: "Salle" });
    const set = (user: string, establishmentId: string, style: string) =>
      setEstablishmentStyle(user, { establishmentId, style }, META);
    await expect(set(o.userId, e.id, "bistrot")).rejects.toBeInstanceOf(PlatformAccessError);
    await expect(set(A.userId, e.id, "inconnu")).rejects.toThrow(/inconnu/);
    await expect(set(A.userId, "pas-un-uuid", "bistrot")).rejects.toThrow(/introuvable/);
    await expect(set(A.userId, o.org.id, "bistrot")).rejects.toThrow(/introuvable/);
    await set(A.userId, e.id, "bistrot");
    await set(A.userId, e.id, "bistrot");
    const [saved] = await db
      .select({ style: schema.establishments.restaurantStyle })
      .from(schema.establishments)
      .where(eq(schema.establishments.id, e.id));
    expect(saved!.style).toBe("bistrot");
    const L = schema.auditLog;
    const log = await db
      .select({ after: L.after, userId: L.userId })
      .from(L)
      .where(and(eq(L.organizationId, o.org.id), eq(L.action, "platform.establishment_style")));
    expect(log).toEqual([{ after: { style: "bistrot" }, userId: A.userId }]);
  });
});

describe("assistance : se connecter sur le compte d'un client", () => {
  it("ouvre une session sur le propriétaire, marquée et journalisée ; Quitter la ferme", async () => {
    const s = await startAssistance(A.userId, R.org.id, META);
    expect(s.userId).toBe(R.userId);
    expect(s.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(2 * 3_600_000 + 1000);
    const row = await getSession(s.token);
    expect(row?.user.id).toBe(R.userId);
    expect(row?.session).toMatchObject({ organizationId: R.org.id, impersonatorUserId: A.userId });
    // Aucune connexion enregistrée pour le client.
    const [u] = await db
      .select({ last: schema.users.lastLoginAt })
      .from(schema.users)
      .where(eq(schema.users.id, R.userId));
    expect(u?.last).toBeNull();
    expect(await endAssistance(s.token, META)).toBe(A.userId);
    expect(await getSession(s.token)).toBeNull();
    const log = await db
      .select({ action: schema.auditLog.action, userId: schema.auditLog.userId, source: schema.auditLog.source })
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, R.org.id), sql`${schema.auditLog.action} LIKE 'platform.assistance_%'`),
      );
    expect(log).toEqual(
      expect.arrayContaining([
        { action: "platform.assistance_start", userId: A.userId, source: "assistance" },
        { action: "platform.assistance_end", userId: A.userId, source: "assistance" },
      ]),
    );
  });

  it("une session ordinaire n'est pas une assistance", async () => {
    const own = await createSession(R.userId, META);
    expect(await endAssistance(own.token, META)).toBeNull();
    expect(await getSession(own.token)).not.toBeNull();
  });

  it("motif obligatoire (audit cyber CY-09)", async () => {
    await expect(startAssistance(A.userId, R.org.id, { ...META, reason: "" })).rejects.toThrow(/motif/);
    await expect(startAssistance(A.userId, R.org.id, { ...META, reason: " ok " })).rejects.toThrow(/motif/);
  });

  it("motif au journal, historique sur la fiche avec durée, compte et motif (AD-12, AD-14)", async () => {
    const s = await startAssistance(A.userId, R.org.id, {
      ...META,
      reason: "  Le restaurant a appelé\npour le planning  ",
    });
    await endAssistance(s.token, META);
    // Une assistance fermée par l'expiration (sans « Quitter ») : durée inconnue.
    await startAssistance(A.userId, R.org.id, META);
    const h = await assistanceHistory(A.userId, R.org.id);
    expect(h[0]).toMatchObject({ minutes: null, reason: "Demande du restaurant", accountName: expect.any(String) });
    const withReason = h.find((v) => v.reason?.startsWith("Le restaurant"));
    // Journal en ajout seul : la durée exacte est testée sur les règles pures ; ici, fermée par « Quitter » = au moins 1 min.
    expect(withReason).toMatchObject({ reason: "Le restaurant a appelé pour le planning", minutes: 1 });
    await expect(assistanceHistory(R.userId, R.org.id)).rejects.toBeInstanceOf(PlatformAccessError);
  });

  it("fiche et liste : villes, SIRET, coordonnées et groupe d'établissements (AD-10, AD-11)", async () => {
    const co = await createCompany(R.ctx, { legalName: "Bistrot SAS" });
    const est = await createEstablishment(R.ctx, { companyId: co.id, name: "Bistrot Lyon", city: "Lyon" });
    await db
      .update(schema.establishments)
      .set({ siret: "12345678900012", contactPhone: "+33612345678" })
      .where(eq(schema.establishments.id, est.id));
    const [g] = await db.insert(schema.establishmentGroups).values({ name: "Groupe Rhône" }).returning();
    await db.insert(schema.establishmentGroupEstablishments).values({ groupId: g!.id, establishmentId: est.id });
    const c = await getPlatformClient(A.userId, R.org.id);
    expect(c.establishments[0]).toMatchObject({
      siret: "12345678900012",
      contactPhone: "+33612345678",
      groups: [{ id: g!.id, name: "Groupe Rhône" }],
    });
    const row = (await listPlatformOrganizations(A.userId)).find((o) => o.id === R.org.id)!;
    expect(row).toMatchObject({ establishments: 1, cities: ["Lyon"], groups: ["Groupe Rhône"] });
  });

  it("refusée sur un client suspendu, sur un administrateur ALTAIR, et sans propriétaire actif", async () => {
    await suspendOrganization(A.userId, R.org.id, META);
    await expect(startAssistance(A.userId, R.org.id, META)).rejects.toThrow(/suspendu/);
    await reactivateOrganization(A.userId, R.org.id, META);
    await expect(startAssistance(A.userId, A.org.id, META)).rejects.toThrow(/Aucun propriétaire actif/);
    await expect(startAssistance(A.userId, R.org.id, META, A.userId)).rejects.toThrow(/ne peut pas/);
  });
});

describe("suppression définitive d'un client", () => {
  it("refusée pour l'organisation de test et sans le nom exact", async () => {
    expect((await clientDeletionPreview(A.userId, A.org.id)).blocker).toMatch(/test/);
    await expect(deleteClient(A.userId, { organizationId: A.org.id, confirmName: "ALTAIR" })).rejects.toThrow(/test/);
    await expect(deleteClient(A.userId, { organizationId: R.org.id, confirmName: "Autre" })).rejects.toThrow(
      /ne correspond pas/,
    );
  });

  it("efface toutes les données d'un client complet, garde le journal, anonymise ses comptes", async () => {
    const C = await makeTenant("Brasserie");
    await populateDemoOrganization(C.ctx, todayParis(), () => {});
    const auditBefore = await auditCount(C.org.id);
    expect(auditBefore).toBeGreaterThan(0);
    const assist = await startAssistance(A.userId, C.org.id, META);

    // AA-03 (v0.602) : la suppression est programmée à J+30, le client suspendu et ses sessions fermées tout de suite.
    const r = await deleteClient(A.userId, { organizationId: C.org.id, confirmName: " Brasserie " }, META);
    expect(r.alreadyPlanned).toBe(false);
    expect(Math.round((r.eraseOn.getTime() - Date.now()) / 86_400_000)).toBe(30);
    expect(await getSession(assist.token)).toBeNull();
    const [planned] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, C.org.id));
    expect(planned?.suspendedAt).not.toBeNull();
    expect(planned?.deletedAt).toBeNull();
    expect((await getPlatformClient(A.userId, C.org.id)).eraseOn).not.toBeNull();
    expect((await runAccountClosures(new Date())).closed).toBe(0);
    // Le 31e jour, le planificateur efface tout.
    expect((await runAccountClosures(new Date(Date.now() + 31 * 86_400_000))).closed).toBeGreaterThanOrEqual(1);

    // Plus aucune ligne de l'organisation, hors journal d'audit et la ligne de l'organisation elle-même.
    const tables = (
      await db.execute<{ table_name: string }>(
        sql`SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'organization_id' AND table_name NOT IN ('audit_log')`,
      )
    ).rows;
    const left: string[] = [];
    for (const t of tables) {
      const n = Number(
        (
          (
            await db.execute(
              sql.raw(`SELECT count(*)::int AS n FROM "${t.table_name}" WHERE organization_id = '${C.org.id}'`),
            )
          ).rows[0] as { n: number }
        ).n,
      );
      if (n) left.push(`${t.table_name}: ${n}`);
    }
    expect(left).toEqual([]);
    const [org] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, C.org.id));
    expect(org?.deletedAt).not.toBeNull();
    const auditAfter = await auditCount(C.org.id);
    expect(auditAfter).toBe(auditBefore + 3); // + début d'assistance + suppression programmée + effacement
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, C.userId));
    expect(u).toMatchObject({ displayName: "Compte supprimé", email: `supprime-${C.userId}@altair.invalid` });
    expect(u?.disabledAt).not.toBeNull();
    // Disparu de la console ; plus de fiche ni d'action possible.
    expect((await listPlatformOrganizations(A.userId)).map((o) => o.id)).not.toContain(C.org.id);
    await expect(getPlatformClient(A.userId, C.org.id)).rejects.toThrow(/introuvable/);
    await expect(suspendOrganization(A.userId, C.org.id, META)).rejects.toThrow(/introuvable/);
    // Les autres clients ne sont pas touchés.
    expect((await getPlatformClient(A.userId, R.org.id)).members).toHaveLength(1);
  }, 120_000);

  it("suppression immédiate : tout est effacé sans attendre, trace au journal, mêmes refus que la suppression à 30 jours", async () => {
    const N = await makeTenant("Pressé");
    await populateDemoOrganization(N.ctx, todayParis(), () => {});
    const now = (userId: string, organizationId: string, confirmName: string) =>
      deleteClientNow(userId, { organizationId, confirmName }, META);
    await expect(now(R.userId, N.org.id, "Pressé")).rejects.toBeInstanceOf(PlatformAccessError);
    await expect(now(A.userId, N.org.id, "Presse")).rejects.toThrow(/ne correspond pas/);
    await expect(now(A.userId, A.org.id, "ALTAIR")).rejects.toThrow(/test/);
    expect((await getPlatformClient(A.userId, N.org.id)).suspendedAt).toBeNull(); // rien n'a bougé

    const r = await now(A.userId, N.org.id, "Pressé");
    expect(r.rows).toBeGreaterThan(0);
    expect(r.accountsAnonymized).toBeGreaterThanOrEqual(1);
    const [org] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, N.org.id));
    expect(org?.deletedAt).not.toBeNull();
    const left = await db.select().from(schema.employees).where(eq(schema.employees.organizationId, N.org.id));
    expect(left).toEqual([]);
    const [trace] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, N.org.id), eq(schema.auditLog.action, "platform.client_delete")));
    expect(trace).toMatchObject({ userId: A.userId, before: { name: "Pressé" } });
    // Deuxième clic ou page restée ouverte : rien d'autre n'est touché.
    await expect(now(A.userId, N.org.id, "Pressé")).rejects.toThrow(/introuvable/);
    expect((await getPlatformClient(A.userId, R.org.id)).members).toHaveLength(1);
  }, 120_000);

  /** Efface le client pendant qu'une écriture, déjà partie, n'est validée qu'une seconde et demie plus tard. */
  async function eraseWhileWriting(
    name: string,
    write: (c: PoolClient, orgId: string, estId: string) => Promise<unknown>,
  ) {
    const W = await makeTenant(name);
    const company = await createCompany(W.ctx, { legalName: `${name} SARL` });
    const est = await createEstablishment(W.ctx, { companyId: company.id, name });
    const writer = await pool.connect();
    try {
      await writer.query("BEGIN");
      await write(writer, W.org.id, est.id);
      const erasing = deleteClientNow(A.userId, { organizationId: W.org.id, confirmName: name }, META);
      const settled = erasing.catch(() => {});
      await new Promise((r) => setTimeout(r, 1500));
      await writer.query("COMMIT");
      await settled;
      await erasing;
    } finally {
      writer.release();
    }
    return W;
  }

  it("un restaurant en plein service s'efface quand même : l'écriture en cours fait recommencer (C14-149)", async () => {
    const W = await eraseWhileWriting("En service", (c, org, est) =>
      c.query(
        "INSERT INTO inventories (organization_id, establishment_id, count_date, created_by) VALUES ($1, $2, '2026-12-25', $3)",
        [org, est, A.userId],
      ),
    );
    const left = await db.select().from(schema.inventories).where(eq(schema.inventories.organizationId, W.org.id));
    expect(left).toEqual([]);
    await expect(getPlatformClient(A.userId, W.org.id)).rejects.toThrow(/introuvable/);
  }, 60_000);

  it("une ligne validée juste après l'effacement est retirée au passage suivant du planificateur (C14-149)", async () => {
    const W = await eraseWhileWriting("Réservation", (c, org) =>
      c.query("INSERT INTO customers (organization_id, last_name) VALUES ($1, 'Client fictif')", [org]),
    );
    const left = () => db.select().from(schema.customers).where(eq(schema.customers.organizationId, W.org.id));
    const lines: string[] = [];
    await closeDueAccounts((l) => lines.push(l));
    expect(await left()).toEqual([]);
    expect(lines.join()).toMatch(/pendant un effacement, retirées : 1/);
    expect((await getPlatformClient(A.userId, R.org.id)).members).toHaveLength(1);
  }, 60_000);

  it("un restaurant qui enregistre sans arrêt s'efface aussi (CA14-03)", async () => {
    const W = await makeTenant("Sans arrêt");
    const company = await createCompany(W.ctx, { legalName: "Sans arrêt SARL" });
    const est = await createEstablishment(W.ctx, { companyId: company.id, name: "Sans arrêt" });
    let stop = false;
    let written = 0;
    const writers = Array.from({ length: 4 }, async () => {
      while (!stop)
        await pool
          .query(
            "INSERT INTO inventories (organization_id, establishment_id, count_date, created_by) VALUES ($1, $2, '2026-12-25', $3)",
            [W.org.id, est.id, A.userId],
          )
          .then(
            () => written++,
            () => {}, // établissement effacé : l'écriture est refusée, c'est le but
          );
    });
    try {
      await new Promise((r) => setTimeout(r, 200));
      await deleteClientNow(A.userId, { organizationId: W.org.id, confirmName: "Sans arrêt" }, META);
    } finally {
      stop = true;
      await Promise.all(writers);
    }
    expect(written).toBeGreaterThan(0);
    const left = await db.select().from(schema.inventories).where(eq(schema.inventories.organizationId, W.org.id));
    expect(left).toEqual([]);
  }, 60_000);

  it("suppression immédiate d'un client dont l'effacement était déjà prévu", async () => {
    const P = await makeTenant("Prévu");
    await deleteClient(A.userId, { organizationId: P.org.id, confirmName: "Prévu" }, META);
    expect((await clientDeletionPreview(A.userId, P.org.id)).blocker).toBeNull();
    await deleteClientNow(A.userId, { organizationId: P.org.id, confirmName: "Prévu" }, META);
    await expect(getPlatformClient(A.userId, P.org.id)).rejects.toThrow(/introuvable/);
  });

  it("un membre qui a une autre société garde son compte", async () => {
    const D = await makeTenant("Cave");
    await db.insert(schema.memberships).values({ userId: R.userId, organizationId: D.org.id, role: "manager" });
    await deleteClient(A.userId, { organizationId: D.org.id, confirmName: "Cave" }, META);
    await runAccountClosures(new Date(Date.now() + 31 * 86_400_000));
    const [gone] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, D.org.id));
    expect(gone?.deletedAt).not.toBeNull();
    const [u] = await db
      .select({ name: schema.users.displayName, disabledAt: schema.users.disabledAt })
      .from(schema.users)
      .where(eq(schema.users.id, R.userId));
    expect(u).toEqual({ name: "Bistrot", disabledAt: null });
  });

  it("AA-03 : suppression annulable pendant 30 jours, réactivation refusée tant qu'elle est prévue", async () => {
    const E = await makeTenant("Annulable");
    await deleteClient(A.userId, { organizationId: E.org.id, confirmName: "Annulable" }, META);
    await expect(
      deleteClient(A.userId, { organizationId: E.org.id, confirmName: "Annulable" }, META),
    ).resolves.toMatchObject({ alreadyPlanned: true });
    await expect(reactivateOrganization(A.userId, E.org.id, META)).rejects.toThrow(/annulez-la d'abord/);
    expect((await getPlatformClient(A.userId, E.org.id)).closureByClient).toBe(false);
    expect(await cancelClientDeletion(A.userId, E.org.id, META)).toEqual({ cancelled: true, suspended: true });
    await runAccountClosures(new Date(Date.now() + 31 * 86_400_000));
    const [org] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, E.org.id));
    expect(org?.deletedAt).toBeNull();
    expect(org?.suspendedAt).not.toBeNull();
    await reactivateOrganization(A.userId, E.org.id, META);
    const actions = (
      await db
        .select({ a: schema.auditLog.action })
        .from(schema.auditLog)
        .where(eq(schema.auditLog.organizationId, E.org.id))
    ).map((x) => x.a);
    expect(actions).toEqual(
      expect.arrayContaining([
        "platform.client_delete_planned",
        "platform.client_delete_cancel",
        "platform.organization_reactivate",
      ]),
    );
  });

  const askClosure = (T: Awaited<ReturnType<typeof makeTenant>>, ago = 0) =>
    db
      .update(schema.organizations)
      .set({ closureRequestedAt: new Date(Date.now() - ago * 86_400_000), closureRequestedBy: T.userId })
      .where(eq(schema.organizations.id, T.org.id));

  it("supprimé pendant que le restaurant demandait sa fermeture : suspendu tout de suite, il ne peut plus annuler (C14-089)", async () => {
    const G = await makeTenant("Croisée");
    await askClosure(G, 10);
    const r = await deleteClient(A.userId, { organizationId: G.org.id, confirmName: "Croisée" }, META);
    expect(r.alreadyPlanned).toBe(false);
    expect(Math.round((r.eraseOn.getTime() - Date.now()) / 86_400_000)).toBe(30);
    const c = await getPlatformClient(A.userId, G.org.id);
    expect(c.closureByClient).toBe(false);
    expect(c.suspendedAt).not.toBeNull();
    await cancelClientDeletion(A.userId, G.org.id, META);
  });

  it("fermeture demandée par le restaurant : signalée comme telle, et son compte ouvert n'est pas dit suspendu (C14-060)", async () => {
    const F = await makeTenant("Fermant");
    await askClosure(F);
    expect(await getPlatformClient(A.userId, F.org.id)).toMatchObject({ closureByClient: true, suspendedAt: null });
    expect(await cancelClientDeletion(A.userId, F.org.id, META)).toEqual({ cancelled: true, suspended: false });
    expect(await getPlatformClient(A.userId, F.org.id)).toMatchObject({ closureByClient: false, eraseOn: null });
    // C16-310 : le propriétaire attendait l'effacement, il apprend qu'il n'aura pas lieu.
    const N = schema.notifications;
    expect(
      await db
        .select({ userId: N.userId, title: N.title })
        .from(N)
        .where(and(eq(N.organizationId, F.org.id), eq(N.kind, "fermeture_annulee"))),
    ).toEqual([{ userId: F.userId, title: "Fermeture du compte annulée" }]);
  });

  it("effacement promis mais impossible : l'étape échoue et l'équipe est prévenue, les autres comptes sont effacés (C14-059)", async () => {
    const G = await makeTenant("Bloqué");
    const H = await makeTenant("Partant");
    await askClosure(G, 31);
    await askClosure(H, 31);
    // Un administrateur ALTAIR devenu membre empêche l'effacement.
    await db.insert(schema.memberships).values({ userId: A.userId, organizationId: G.org.id, role: "staff" });
    const lines: string[] = [];
    await expect(closeDueAccounts((l) => lines.push(l))).rejects.toThrow("1 compte à effacer");
    expect(lines).toEqual(["comptes fermés : 1"]);
    const [h] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, H.org.id));
    expect(h?.deletedAt).not.toBeNull();
    await db.delete(schema.memberships).where(eq(schema.memberships.organizationId, G.org.id));
    await expect(closeDueAccounts(() => {})).resolves.toEqual({ closed: 1, failed: 0 });
  });
});
