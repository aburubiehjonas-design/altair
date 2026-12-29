/** Audit 360°, chantier 04, tours 151-153 : ce qui s'arrête se dit, une seule fois. Données fictives, aucun réseau. */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { seal } from "@/lib/auth/secret-box";
import { db, pool, schema } from "@/lib/db/pool";
import { boucleRapide, echecsDesBoucles } from "@/lib/scheduler";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { syncAdSpend } from "@/lib/services/marketing/ads";
import { runClubSyncs } from "@/lib/services/marketing/group-bookings";
import { checkMetaAccess, META_REVOKED } from "@/lib/services/marketing/social-acces";
import type { MetaFetcher } from "@/lib/social/meta";
import { runPresenceAlerts } from "@/lib/services/marketing/presence";
import { generateGooglePostDrafts } from "@/lib/services/marketing/google-posts-brouillons";
import { avecPanneBase, makeTenant, resetTestDatabase } from "./helpers";

const IC = schema.integrationConnections,
  N = schema.notifications,
  L = schema.auditLog;
const NOW = new Date();
const TODAY = NOW.toISOString().slice(0, 10);
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
const previousKey = process.env.SECRETS_ENCRYPTION_KEY;

const alertes = (kind: string) =>
  db
    .select()
    .from(N)
    .where(and(eq(N.kind, kind), isNull(N.readAt)));
const journal = (action: string) => db.$count(L, eq(L.action, action));
const relier = async (provider: string, v: Partial<typeof IC.$inferInsert> = {}) => {
  await db.insert(IC).values({
    organizationId: A.org.id,
    establishmentId: est,
    provider,
    status: "connected",
    autoSync: true,
    secretEnc: seal("fictif"),
    ...v,
  });
};
const etat = async () => (await db.select().from(IC).where(eq(IC.establishmentId, est)))[0]!;
const reparer = () => db.update(IC).set({ status: "connected", lastError: null });
const jamais: MetaFetcher = async () => {
  throw new Error("aucun appel attendu");
};

beforeAll(async () => {
  process.env.SECRETS_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  await resetTestDatabase();
  A = await makeTenant("Arrets", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Arrets SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot Test" })).id;
});
beforeEach(async () => {
  await db.delete(N);
  await db.delete(IC);
});
afterAll(async () => {
  if (previousKey === undefined) delete process.env.SECRETS_ENCRYPTION_KEY;
  else process.env.SECRETS_ENCRYPTION_KEY = previousKey;
  await pool.end();
});

describe("compte relié qui s'arrête", () => {
  it("Club : la personne qui l'a relié n'a plus accès, la direction l'apprend une fois (C04-409)", async () => {
    await relier("club_groupes", { publicConfig: { connectedBy: "00000000-0000-4000-8000-000000000000" } });
    await runClubSyncs(NOW);
    await runClubSyncs(NOW);
    expect((await etat()).status).toBe("error");
    const [a, ...autres] = await alertes("groupe_club");
    expect(autres).toEqual([]);
    expect(a).toMatchObject({
      title: "Club : les groupes ne sont plus lus",
      href: `/administration/connexions?e=${est}`,
      userId: A.userId,
    });
    expect(a!.body).toContain("Le Bistrot Test : ");
    expect(await journal("integration.club_groupes.sync_stopped")).toBe(1);
    // Encore à faire : l'alerte reste non lue. Compte relié de nouveau : elle se règle.
    await settleSolvedAlerts();
    expect(await alertes("groupe_club")).toHaveLength(1);
    await reparer();
    await settleSolvedAlerts();
    expect(await alertes("groupe_club")).toHaveLength(0);
  });

  it("Facebook et Instagram : accès devenu illisible, dit une fois (C04-409)", async () => {
    await relier("meta", { secretEnc: "illisible", publicConfig: { pageId: "123456" } });
    await checkMetaAccess(NOW, db, jamais);
    await checkMetaAccess(NOW, db, jamais);
    expect(await alertes("social_echec")).toMatchObject([{ title: "Instagram / Facebook : à relier de nouveau" }]);
    expect(await journal("social.meta_unreadable")).toBe(1);
    await settleSolvedAlerts();
    expect(await alertes("social_echec")).toHaveLength(1);
  });

  it("accès déjà retiré puis illisible : le motif change, sans seconde alerte", async () => {
    await relier("meta", {
      secretEnc: "illisible",
      status: "error",
      lastError: META_REVOKED,
      publicConfig: { pageId: "123456" },
    });
    await checkMetaAccess(NOW, db, jamais);
    expect(await etat()).toMatchObject({ status: "error", lastError: expect.stringContaining("illisible") });
    expect(await alertes("social_echec")).toHaveLength(0);
  });

  it("publicité : accès refusé ou illisible, le budget n'est plus surveillé et cela se dit (C04-410)", async () => {
    const refuse: MetaFetcher = async () => ({
      status: 400,
      text: async () => JSON.stringify({ error: { message: "Session has expired", code: 190 } }),
    });
    await relier("meta_ads", { publicConfig: { accountId: "act_123456", currency: "EUR" } });
    expect(await syncAdSpend(TODAY, NOW, db, refuse)).toEqual({ read: 0, failed: 1 });
    expect((await etat()).status).toBe("error");
    expect(await alertes("publicite_budget")).toMatchObject([
      { title: "Publicité Meta : lecture arrêtée", href: `/marketing-aujourdhui/publicite?e=${est}` },
    ]);
    await settleSolvedAlerts();
    expect(await alertes("publicite_budget")).toHaveLength(1);
    await reparer();
    await settleSolvedAlerts();
    expect(await alertes("publicite_budget")).toHaveLength(0);

    await db.delete(IC);
    await relier("meta_ads", { secretEnc: "illisible", publicConfig: { accountId: "act_123456" } });
    await syncAdSpend(TODAY, NOW, db, jamais);
    expect(await etat()).toMatchObject({ status: "error", lastError: expect.stringContaining("illisible") });
    expect(await alertes("publicite_budget")).toHaveLength(1);
  });

  it("publicité : une panne passagère de Meta n'arrête rien et ne sonne pas", async () => {
    // Panne, puis limites d'appels (codes 17 et 80004, rendus avec un statut 400 ou 403) : C04-411.
    for (const [status, code] of [
      [500, 2],
      [400, 2],
      [400, 17],
      [400, 80004],
      [403, 80000],
    ]) {
      await db.delete(IC);
      await relier("meta_ads", { publicConfig: { accountId: "act_123456" } });
      const panne: MetaFetcher = async () => ({
        status: status!,
        text: async () => JSON.stringify({ error: { message: "try later", code } }),
      });
      expect(await syncAdSpend(TODAY, NOW, db, panne)).toEqual({ read: 0, failed: 1 });
      expect((await etat()).status, `code ${code}`).toBe("connected");
    }
    expect(await alertes("publicite_budget")).toHaveLength(0);
  });
});

describe("boucles rapides (C04-412)", () => {
  it("une boucle en échec est donnée à la supervision, puis oubliée dès qu'elle remarche", async () => {
    const erreurs = vi.spyOn(console, "error").mockImplementation(() => {});
    await boucleRapide("avis Google", 99_000_001, async () => {
      throw new Error("base injoignable");
    });
    erreurs.mockRestore();
    expect(echecsDesBoucles()).toEqual([{ name: "avis Google", error: "base injoignable" }]);
    await boucleRapide("avis Google", 99_000_001, async () => {});
    expect(echecsDesBoucles()).toEqual([]);
  });
});

describe("préparations en échec (C04-412)", () => {
  const LUNDI = new Date("2026-12-28T09:00:00Z");
  const plusTard = new Date(LUNDI.getTime() + 15 * 60_000);

  it("présence du lundi : l'échec est donné à la supervision, encore à la passe suivante", async () => {
    await relier("meta", { publicConfig: { pageName: "Page Test" } });
    const erreurs = vi.spyOn(console, "error").mockImplementation(() => {});
    await avecPanneBase("integration_connections", "provider", "meta", async () => {
      await expect(runPresenceAlerts(LUNDI, db)).rejects.toThrow("présence en ligne du lundi");
      await expect(runPresenceAlerts(plusTard, db)).rejects.toThrow("présence en ligne du lundi");
    });
    erreurs.mockRestore();
    expect(await runPresenceAlerts(new Date(LUNDI.getTime() + 2 * 3_600_000), db)).toMatchObject({ checked: 1 });
  });

  it("actualités Google : même règle pour la préparation", async () => {
    await db.insert(schema.googlePostSettings).values({
      organizationId: A.org.id,
      establishmentId: est,
      enabled: true,
      updatedBy: A.userId,
      updatedAt: LUNDI,
    });
    const erreurs = vi.spyOn(console, "error").mockImplementation(() => {});
    await avecPanneBase("google_post_settings", "enabled", "true", async () => {
      await expect(generateGooglePostDrafts(LUNDI, db)).rejects.toThrow("actualités Google");
      await expect(generateGooglePostDrafts(plusTard, db)).rejects.toThrow("actualités Google");
    });
    erreurs.mockRestore();
  });
});
