/**
 * Publicité en lecture (v0.639, audit Marketing lot 6) : connexion Meta « ads_read » seule et distincte de la connexion des
 * pages, choix du compte, lecture jour par jour (GET seulement, jamais d'écriture chez Meta), budget prévu et alertes 80/100 %,
 * Google Ads affiché « non relié », droits et isolation. Faux Meta injecté : aucune requête réseau.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { brokenConnections } from "@/lib/services/account/connect";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import type { MetaFetcher } from "@/lib/social/meta";
import { finishMetaConnect } from "@/lib/services/marketing/social-connexion";
import {
  adsOverview,
  adsReadRange,
  beginMetaAdsConnect,
  chooseMetaAdAccount,
  disconnectMetaAds,
  finishMetaAdsConnect,
  isAdsFlow,
  setAdBudget,
  syncAdSpend,
} from "@/lib/services/marketing/ads";
import { marketingToday } from "@/lib/services/marketing/today";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-19T09:00:00Z");
const TODAY = "2026-12-19";
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });

const calls: { method: string; path: string; params: URLSearchParams }[] = [];
const accounts = [
  { id: "act_111111", name: "Bistrot pub", currency: "EUR", account_status: 1 },
  { id: "act_222222", name: "Autre compte", currency: "EUR", account_status: 1 },
];
const daySpend = "40.00";
const fake: MetaFetcher = async (url, init) => {
  const u = new URL(url);
  const path = u.pathname.replace(/^\/v[\d.]+/, "");
  calls.push({ method: init.method, path, params: u.searchParams });
  const ok = (body: unknown) => ({ status: 200, text: async () => JSON.stringify(body) });
  if (path === "/oauth/access_token") return ok({ access_token: "EAAads" + "z".repeat(40), expires_in: 5_184_000 });
  if (path === "/me/adaccounts") return ok({ data: accounts });
  if (/^\/act_\d+\/insights$/.test(path)) {
    const r = JSON.parse(u.searchParams.get("time_range")!) as { since: string; until: string };
    const out = [];
    for (
      let d = new Date(`${r.since}T12:00:00Z`);
      d <= new Date(`${r.until}T12:00:00Z`);
      d = new Date(d.getTime() + 86_400_000)
    ) {
      const day = d.toISOString().slice(0, 10);
      out.push({
        date_start: day,
        spend: day.startsWith("2026-12") ? daySpend : "1.00",
        impressions: "100",
        clicks: "3",
        reach: "90",
      });
    }
    return ok({ data: out });
  }
  return { status: 404, text: async () => "{}" };
};

beforeAll(async () => {
  await resetTestDatabase();
  Object.assign(process.env, {
    META_APP_ID: "1234567890",
    META_APP_SECRET: "a".repeat(32),
    APP_URL: "https://altair.test",
  });
  A = await makeTenant("Pub");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Pub SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot", city: "Lyon" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("publicité en lecture", () => {
  it("relit le mois précédent (corrections de Meta) jusqu'à aujourd'hui", () => {
    expect(adsReadRange("2026-12-19")).toEqual({ since: "2026-11-01", until: "2026-12-19" });
    expect(adsReadRange("2027-01-03")).toEqual({ since: "2026-12-01", until: "2027-01-03" });
  });

  it("connexion à part, autorisation ads_read seule ; la connexion des pages refuse ce retour", async () => {
    await expect(beginMetaAdsConnect(as("manager"), est)).rejects.toThrow(PermissionDeniedError);
    const { url, cookie } = await beginMetaAdsConnect(A.ctx, est, undefined, NOW);
    const u = new URL(url);
    expect(u.searchParams.get("scope")).toBe("ads_read");
    expect(u.searchParams.get("redirect_uri")).toBe("https://altair.test/connect/oauth/meta/retour");
    expect(isAdsFlow(cookie)).toBe(true);
    const state = u.searchParams.get("state")!;
    await expect(finishMetaConnect(A.ctx, { code: "c", state }, cookie, undefined, NOW, fake)).rejects.toThrow(
      /expirée ou invalide/,
    );
    await expect(finishMetaAdsConnect(B.ctx, { code: "c", state }, cookie, undefined, NOW, fake)).rejects.toThrow();
    const r = await finishMetaAdsConnect(A.ctx, { code: "c", state }, cookie, undefined, NOW, fake);
    expect(r).toEqual({ back: `/marketing-aujourdhui/publicite?e=${est}`, linked: null });
    const o = await adsOverview(A.ctx, est, TODAY, undefined, NOW);
    expect(o.meta.state).toBe("choisir");
    expect(o.meta.accounts.map((a) => a.id)).toEqual(["act_111111", "act_222222"]);
    expect(JSON.stringify(o)).not.toContain("EAAads");
    const [row] = await db
      .select()
      .from(schema.integrationConnections)
      .where(eq(schema.integrationConnections.provider, "meta_ads"));
    expect(row!.secretEnc).not.toContain("EAAads");
    await expect(chooseMetaAdAccount(A.ctx, est, "act_999")).rejects.toThrow(/introuvable/);
    await chooseMetaAdAccount(A.ctx, est, "act_111111");
  });

  it("autre compte choisi pendant la lecture : les dépenses de l'ancien ne sont pas gardées (C12-050)", async () => {
    const pendant: MetaFetcher = async (url, init) => {
      if (url.includes("act_111111")) await chooseMetaAdAccount(A.ctx, est, "act_222222");
      return fake(url, init);
    };
    expect(await syncAdSpend(TODAY, NOW, undefined, pendant)).toEqual({ read: 0, failed: 0 });
    expect(await db.$count(schema.adSpendDays)).toBe(0);
    await chooseMetaAdAccount(A.ctx, est, "act_111111");
  });

  it("lit les dépenses jour par jour, uniquement en GET, au plus toutes les 6 h", async () => {
    calls.length = 0;
    expect(await syncAdSpend(TODAY, NOW, undefined, fake)).toEqual({ read: 1, failed: 0 });
    expect(calls.every((c) => c.method === "GET")).toBe(true);
    expect(calls[0]!.path).toBe("/act_111111/insights");
    expect(calls[0]!.params.get("fields")).toBe("spend,impressions,clicks,reach");
    const days = await db.select().from(schema.adSpendDays).where(eq(schema.adSpendDays.establishmentId, est));
    expect(days).toHaveLength(30 + 19);
    expect(await syncAdSpend(TODAY, new Date(NOW.getTime() + 3_600_000), undefined, fake)).toEqual({
      read: 0,
      failed: 0,
    });
    const o = await adsOverview(A.ctx, est, TODAY, undefined, NOW);
    expect(o.meta.state).toBe("relie");
    expect(o.meta.spend?.toFixed()).toBe("760.00"); // 19 jours × 40,00 €
    expect(o.meta.impressions).toBe(1900);
    expect(o.meta.level).toBeNull(); // pas de budget prévu
    expect(o.google.state).toBe("non_relie");
  });

  it("budget prévu : alerte à 80 % puis dépassement, sur Aujourd'hui aussi", async () => {
    await expect(setAdBudget(as("viewer"), est, "meta", "900")).rejects.toThrow(PermissionDeniedError);
    await expect(setAdBudget(A.ctx, est, "meta", "beaucoup")).rejects.toThrow(/montant invalide/);
    await setAdBudget(A.ctx, est, "meta", "900,00");
    expect((await adsOverview(A.ctx, est, TODAY, undefined, NOW)).meta.level).toBe("attention"); // 760 / 900 = 84 %
    await setAdBudget(A.ctx, est, "meta", "2000");
    expect((await adsOverview(A.ctx, est, TODAY, undefined, NOW)).meta.level).toBe("ok");
    await setAdBudget(A.ctx, est, "meta", "700");
    expect((await adsOverview(A.ctx, est, TODAY, undefined, NOW)).meta.level).toBe("depasse");
    const t = await marketingToday(A.ctx, est, TODAY, NOW);
    expect(t.alerts.map((a) => a.text)).toContain("Publicité Meta : budget du mois dépassé.");
    // Dépensé exactement le budget : atteint, pas dépassé.
    await setAdBudget(A.ctx, est, "meta", "760");
    expect((await adsOverview(A.ctx, est, TODAY, undefined, NOW)).meta).toMatchObject({
      level: "depasse",
      reached: true,
    });
    expect((await marketingToday(A.ctx, est, TODAY, NOW)).alerts.map((a) => a.text)).toContain(
      "Publicité Meta : budget du mois atteint.",
    );
    await setAdBudget(A.ctx, est, "meta", "");
    expect(await db.select().from(schema.adBudgets)).toHaveLength(0);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "ads.budget")));
    expect(audit.length).toBe(5);
  });

  it("budget prévu : une notification à 80 %, une au dépassement, réglée si le budget est relevé (C16-116)", async () => {
    const N = schema.notifications;
    const bell = () =>
      db
        .select()
        .from(N)
        .where(and(eq(N.kind, "publicite_budget"), isNull(N.readAt)));
    let h = 0;
    const read = () => syncAdSpend(TODAY, new Date(NOW.getTime() + (h += 7) * 3_600_000), undefined, fake);
    await db.update(schema.organizations).set({ modulePacks: ["haccp", "marketing"] });
    await setAdBudget(A.ctx, est, "meta", "900");
    // C16-131 : sujet coupé par tous, rien n'est noté ; rallumé, l'alerte part.
    const P = schema.notificationPreferences;
    await db.insert(P).values(
      (["in_app", "push", "email"] as const).map((channel) => ({
        organizationId: A.org.id,
        userId: A.ctx.userId,
        category: "publicite",
        channel,
        enabled: false,
      })),
    );
    await read();
    expect(await bell()).toHaveLength(0);
    await db.delete(P).where(eq(P.category, "publicite"));
    await read();
    await read();
    const [n, ...others] = await bell();
    expect(others).toHaveLength(0);
    expect(n).toMatchObject({
      title: "Publicité Meta : au moins 80 % du budget dépensés",
      href: `/marketing-aujourdhui/publicite?e=${est}`,
      organizationId: A.org.id,
    });
    await setAdBudget(A.ctx, est, "meta", "700");
    await read();
    await read();
    expect((await bell()).map((x) => x.title)).toEqual(["Publicité Meta : budget du mois atteint ou dépassé"]);
    await setAdBudget(A.ctx, est, "meta", "2000");
    await read();
    expect(await bell()).toHaveLength(0);
    expect(await db.$count(N, eq(N.kind, "publicite_budget"))).toBe(2);
    await setAdBudget(A.ctx, est, "meta", "");
  });

  it("autre compte choisi : ses jours remplacent ceux de l'ancien ; un mois sans publicité est un vrai zéro", async () => {
    await db
      .update(schema.integrationConnections)
      .set({ publicConfig: { accounts, accountId: null } })
      .where(eq(schema.integrationConnections.provider, "meta_ads"));
    await chooseMetaAdAccount(A.ctx, est, "act_222222");
    // Le nouveau compte n'a tourné qu'un jour : 12,50 €, pas 12,50 € en plus des 760 € de l'ancien compte.
    const one: MetaFetcher = async () => ({
      status: 200,
      text: async () =>
        JSON.stringify({ data: [{ date_start: "2026-12-10", spend: "12.50", impressions: "10", clicks: "1" }] }),
    });
    const at = (h: number) => new Date(NOW.getTime() + h * 3_600_000);
    expect(await syncAdSpend(TODAY, at(1), undefined, one)).toEqual({ read: 1, failed: 0 });
    let m = (await adsOverview(A.ctx, est, TODAY, undefined, NOW)).meta;
    expect(m.spend?.toFixed()).toBe("12.50");
    expect(m.impressions).toBe(10);
    // Lu avec succès, aucun jour rendu : zéro dépensé, avec la date de lecture (et non « Donnée manquante »).
    const none: MetaFetcher = async () => ({ status: 200, text: async () => JSON.stringify({ data: [] }) });
    await syncAdSpend(TODAY, at(8), undefined, none);
    m = (await adsOverview(A.ctx, est, TODAY, undefined, NOW)).meta;
    expect(m.spend?.toFixed()).toBe("0.00");
    expect(m).toMatchObject({ currency: "EUR", lastReadAt: at(8) });
    // Mois suivant, pas encore relu : la donnée manque.
    expect((await adsOverview(A.ctx, est, "2027-01-01", undefined, NOW)).meta.spend).toBeNull();
    // Compte de nouveau lu pour la suite.
    await db.update(schema.integrationConnections).set({ lastSyncAt: null });
  });

  it("réponse illisible : les dépenses gardées restent, et l'accueil le dit au troisième échec (C04-413, C04-415)", async () => {
    const t0 = NOW.getTime() + 100 * 3_600_000;
    const lire = (i: number, f: MetaFetcher) => syncAdSpend(TODAY, new Date(t0 + i * 7 * 3_600_000), undefined, f);
    await lire(0, fake);
    const depense = async () => (await adsOverview(A.ctx, est, TODAY, undefined, NOW)).meta;
    const avant = await depense();
    expect(avant.spend?.toFixed()).toBe("760.00");
    const publicite = async () =>
      (await brokenConnections(A.ctx, [est], ["marketing"])).filter((c) => c.key === "meta_ads").length;
    for (const [i, texte] of ["", "<html>", "{}"].entries()) {
      expect(await publicite()).toBe(0);
      expect(await lire(i + 1, async () => ({ status: 200, text: async () => texte }))).toEqual({ read: 0, failed: 1 });
      expect(await depense()).toMatchObject({ state: "relie", lastReadAt: avant.lastReadAt });
      expect((await depense()).spend?.toFixed()).toBe("760.00");
      expect((await depense()).lastError).toContain("illisible");
    }
    expect(await publicite()).toBe(1);
    await lire(4, fake);
    expect(await publicite()).toBe(0);
    await db.update(schema.integrationConnections).set({ lastSyncAt: null });
  });

  it("accès refusé par Meta : arrêt et message ; isolation ; retrait de l'accès", async () => {
    const denied: MetaFetcher = async () => ({
      status: 403,
      text: async () => JSON.stringify({ error: { code: 200, message: "Requires ads_read permission" } }),
    });
    expect(await syncAdSpend(TODAY, new Date(NOW.getTime() + 7 * 3_600_000), undefined, denied)).toEqual({
      read: 0,
      failed: 1,
    });
    const o = await adsOverview(A.ctx, est, TODAY, undefined, NOW);
    expect(o.meta.state).toBe("erreur");
    expect(o.meta.lastError).toMatch(/Permission Meta manquante/);
    await expect(adsOverview(B.ctx, est, TODAY)).rejects.toThrow(PermissionDeniedError);
    const relier = async (now: Date) => {
      const { url, cookie } = await beginMetaAdsConnect(A.ctx, est, undefined, now);
      const state = new URL(url).searchParams.get("state");
      return (await finishMetaAdsConnect(A.ctx, { code: "c", state }, cookie, undefined, now, fake)).linked;
    };
    // C04-420 : accès arrêté, puis accès bientôt fini : le compte déjà choisi le reste et la lecture continue.
    expect(await relier(NOW)).toBe("Autre compte");
    expect((await adsOverview(A.ctx, est, TODAY, undefined, NOW)).meta.state).toBe("relie");
    expect(await relier(new Date(NOW.getTime() + 55 * 86_400_000))).toBe("Autre compte");
    // Accès qui marche : relier de nouveau sert à changer de compte ; tant qu'il n'est pas choisi, Aujourd'hui le dit.
    expect(await relier(new Date(NOW.getTime() + 56 * 86_400_000))).toBeNull();
    expect((await marketingToday(A.ctx, est, TODAY, NOW)).alerts.map((a) => a.text)).toContain(
      "Publicité Meta : compte publicitaire à choisir. En attendant, aucune dépense n'est lue.",
    );
    await disconnectMetaAds(A.ctx, est);
    expect((await adsOverview(A.ctx, est, TODAY, undefined, NOW)).meta.state).toBe("absent");
  });
});
