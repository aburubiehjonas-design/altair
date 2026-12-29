/**
 * Avis Google automatiques (v0.132) : avec le compte Google relié par l'unique connexion Google d'ALTAIR (google_account,
 * google-account.ts), synchronisation, publication automatique par note, renouvellement du jeton, déconnexion.
 * Google n'est JAMAIS appelé : un faux Google (fetcher injecté) répond, et `fetch` lève une erreur s'il était utilisé.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, gt, inArray, isNotNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { GoogleFetcher } from "@/lib/google/business";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addReview } from "@/lib/services/marketing/reputation";
import { saveReply } from "@/lib/services/marketing/reputation-reponses";
import { saveReputationPolicy } from "@/lib/services/marketing/reputation-policy";
import { CHANGE_AVANT_ENVOI, versionTexte } from "@/lib/marketing/version-vue";
import { setPaused } from "@/lib/services/steering/automations";
import {
  GOOGLE_ACCOUNT_PROVIDER,
  beginGoogleConnect,
  disconnectGoogleAccount,
  finishGoogleConnect,
  readGoogleTokens,
  sealGoogleTokens,
  type HttpFetcher,
} from "@/lib/services/account/google-account";
import { connectorDetail, disconnectConnector } from "@/lib/services/account/connect";
import {
  getGoogleStatus,
  listGoogleLocations,
  runGoogleReviews,
  setEstablishmentLocation,
  syncGoogleReviews,
} from "@/lib/services/marketing/google-business";
import { cancelScheduledReply, editScheduledReply, publishNow } from "@/lib/services/marketing/avis-auto-actions";
import { getAutopublish, saveAutopublish } from "@/lib/services/marketing/review-autopublish";
import { publishDueReplies } from "@/lib/services/marketing/avis-auto-publication";
import { scheduleAutoReplies } from "@/lib/services/marketing/avis-auto-programmation";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { accesArrete, makeTenant, resetTestDatabase } from "./helpers";

process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client.apps.googleusercontent.com";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-client-secret";
process.env.APP_URL = "https://altair.test";

const SCOPE = "https://www.googleapis.com/auth/business.manage";
const REFRESH = "1//refresh-token-SECRET-0123456789";
const ACCESS = "ya29.access-token-SECRET",
  ACCESS_R = "ya29.refreshed-token-SECRET";
const REFRESH_B = "1//refresh-token-B-SECRET",
  ACCESS_B = "ya29.access-token-B-SECRET";
const LOC10 = "accounts/1/locations/10",
  LOC11 = "accounts/1/locations/11",
  LOC20 = "accounts/2/locations/20";
type GReview = {
  name: string;
  reviewId: string;
  starRating: string;
  reviewer: { displayName?: string; isAnonymous?: boolean };
  comment?: string;
  createTime: string;
  updateTime: string;
  reviewReply?: { comment: string; updateTime: string };
};
const STAR = ["", "ONE", "TWO", "THREE", "FOUR", "FIVE"];

/* ───────── Faux Google (un compte Google par organisation : compte 1 pour A, compte 2 pour B) ───────── */
const store = new Map<string, GReview[]>([
  [LOC10, []],
  [LOC11, []],
  [LOC20, []],
]);
const calls: string[] = [];
const authUsed: string[] = [];
const putFailures: number[] = [];
let revoked = false;
const res = (status: number, body: unknown): Awaited<ReturnType<GoogleFetcher>> => ({
  status,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});
const accountOf = (auth: string | undefined) =>
  auth === `Bearer ${ACCESS}` || auth === `Bearer ${ACCESS_R}` ? "1" : auth === `Bearer ${ACCESS_B}` ? "2" : null;
const fake: GoogleFetcher = async (url, init) => {
  const u = new URL(url);
  calls.push(`${init.method} ${u.host}${u.pathname}`);
  if (u.host === "oauth2.googleapis.com" && u.pathname === "/token") {
    const b = new URLSearchParams(init.body);
    if (b.get("grant_type") === "refresh_token") {
      if (b.get("refresh_token") === REFRESH_B)
        return res(200, { access_token: ACCESS_B, expires_in: 3600, scope: SCOPE });
      return revoked || b.get("refresh_token") !== REFRESH
        ? res(400, { error: "invalid_grant" })
        : res(200, { access_token: ACCESS_R, expires_in: 3600, scope: SCOPE });
    }
    if (!b.get("code_verifier")) return res(400, { error: "invalid_request" });
    const code = b.get("code");
    if (code === "code-b")
      return res(200, {
        access_token: ACCESS_B,
        expires_in: 3600,
        refresh_token: REFRESH_B,
        scope: `openid email ${SCOPE}`,
      });
    if (code === "code-noscope")
      return res(200, { access_token: ACCESS, expires_in: 3600, refresh_token: REFRESH, scope: "openid email" });
    return res(200, {
      access_token: ACCESS,
      expires_in: 3600,
      refresh_token: REFRESH,
      scope: `openid email profile ${SCOPE}`,
      token_type: "Bearer",
    });
  }
  if (u.host === "oauth2.googleapis.com" && u.pathname === "/revoke") return res(200, {});
  const acc = accountOf(init.headers.Authorization);
  if (!acc) return res(401, {});
  authUsed.push(`${acc} ${u.pathname}`);
  if (u.host === "openidconnect.googleapis.com")
    return res(200, {
      email: acc === "1" ? "bistrot@gmail.com" : "ailleurs@gmail.com",
      email_verified: true,
      name: acc === "1" ? "Bistrot" : "Ailleurs",
    });
  if (u.pathname === "/v1/accounts")
    return res(200, { accounts: [{ name: `accounts/${acc}`, accountName: acc === "1" ? "Bistrot" : "Ailleurs" }] });
  if (u.pathname === "/v1/accounts/1/locations")
    return acc === "1"
      ? res(200, {
          locations: [
            { name: "locations/10", title: "Le Bistrot (Google)" },
            { name: "locations/11", title: "La Brasserie (Google)" },
          ],
        })
      : res(403, {});
  if (u.pathname === "/v1/accounts/2/locations")
    return acc === "2" ? res(200, { locations: [{ name: "locations/20", title: "Ailleurs (Google)" }] }) : res(403, {});
  const m = u.pathname.match(/^\/v4\/(accounts\/(\d)\/locations\/\d+)\/reviews(?:\/([\w-]+))?(\/reply)?$/);
  if (m) {
    if (m[2] !== acc) return res(403, {});
    const list = store.get(m[1]!) ?? [];
    if (!m[3])
      return res(200, {
        reviews: [...list].sort((a, b) => b.updateTime.localeCompare(a.updateTime)),
        totalReviewCount: list.length,
      });
    const r = list.find((x) => x.reviewId === m[3]);
    if (!r) return res(404, {});
    if (!m[4]) return res(200, r);
    const fail = putFailures.shift();
    if (fail) return res(fail, { error: { status: "ERR" } });
    const comment = (JSON.parse(init.body!) as { comment: string }).comment;
    r.reviewReply = { comment, updateTime: new Date().toISOString() };
    return res(200, { comment, updateTime: r.reviewReply.updateTime, reviewReplyState: "PUBLISHED" });
  }
  return res(404, {});
};
/** Le même faux Google au format du flux de connexion (google-account.ts). */
const http: HttpFetcher = async (url, init) => {
  const r = await fake(url, {
    method: (init?.method ?? "GET") as "GET" | "POST",
    headers: init?.headers ?? {},
    body: init?.body,
  });
  return {
    ok: r.status >= 200 && r.status < 300,
    status: r.status,
    json: async () => JSON.parse(await r.text()) as unknown,
  };
};
let seq = 0;
function gReview(loc: string, rating: number, createTime: Date, extra: Partial<GReview> = {}) {
  const id = `rev${++seq}`;
  const r: GReview = {
    name: `${loc}/reviews/${id}`,
    reviewId: id,
    starRating: STAR[rating]!,
    reviewer: { displayName: `Client ${seq}` },
    // Reproche ordinaire : un avis 1 à 3 ★ avec un mot inhabituel attendrait une relecture (CA21-05).
    comment: `Repas correct, service un peu long (${seq})`,
    createTime: createTime.toISOString(),
    updateTime: createTime.toISOString(),
    ...extra,
  };
  store.get(loc)!.push(r);
  return r;
}
const puts = () => calls.filter((c) => c.startsWith("PUT")).length;
const at = (iso: string) => new Date(iso);
const reviewByExt = async (ext: string) =>
  (await db.select().from(schema.reviews).where(eq(schema.reviews.externalId, ext)))[0]!;
const pubOf = async (ext: string) =>
  (
    await db
      .select()
      .from(schema.reviewPublications)
      .where(eq(schema.reviewPublications.reviewId, (await reviewByExt(ext)).id))
  )[0];
const LEVELS = (on: Partial<Record<1 | 2 | 3 | 4 | 5, number>>) =>
  Object.fromEntries(
    [1, 2, 3, 4, 5].map((n) => [
      String(n),
      { enabled: on[n as 1] !== undefined, delayMinutes: (on[n as 1] ?? 1) * 60 },
    ]),
  );
const gAccount = async (org: string) =>
  (
    await db
      .select()
      .from(schema.integrationConnections)
      .where(
        and(
          eq(schema.integrationConnections.organizationId, org),
          eq(schema.integrationConnections.provider, GOOGLE_ACCOUNT_PROVIDER),
        ),
      )
  )[0];

let A: Awaited<ReturnType<typeof makeTenant>>,
  B: Awaited<ReturnType<typeof makeTenant>>,
  D: Awaited<ReturnType<typeof makeTenant>>;
let est1: string, est2: string, estB: string, manualId: string;
const T0 = at("2026-11-30T08:00:00Z"); // 9 h à Paris

/** Bouton « Se connecter avec Google » (flux unique de main) : début puis retour de Google avec le code. */
async function linkGoogle(ctx = A.ctx, code = "code-ok", now = T0) {
  const { url, cookie } = beginGoogleConnect(ctx, now);
  return finishGoogleConnect(ctx, { code, state: new URL(url).searchParams.get("state") }, cookie, db, http, now);
}

// Alertes 1 ★ / transmissions 2 ★ retirées par défaut (v0.329) : testées ici avec leur interrupteur de rétablissement.
process.env.ALTAIR_REVIEW_ALERTS = "1";

beforeAll(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  await resetTestDatabase();
  A = await makeTenant("Google", "owner", ["marketing"]);
  B = await makeTenant("Autre", "owner", ["marketing"]);
  D = await makeTenant("Demo", "owner", ["marketing"]);
  await db.update(schema.organizations).set({ isDemo: true }).where(eq(schema.organizations.id, D.ctx.organizationId));
  const co = await createCompany(A.ctx, { legalName: "Avis SAS" });
  est1 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Brasserie" })).id;
  const coB = await createCompany(B.ctx, { legalName: "Autre SAS" });
  estB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Ailleurs" })).id;
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});

describe("compte Google relié (connexion unique google_account)", () => {
  it("sans compte Google relié : rien n'est lu, activation refusée, la page renvoie vers le bouton existant", async () => {
    const st = await getGoogleStatus(A.ctx);
    expect(st).toMatchObject({
      configured: true,
      connected: false,
      hasToken: false,
      connectHref: "/administration/connexions",
    });
    await expect(listGoogleLocations(A.ctx, T0, db, fake)).rejects.toThrow(/non relié/);
    await expect(
      saveAutopublish(A.ctx, est1, { levels: LEVELS({ 5: 1 }), confirmation: "PUBLIER AUTOMATIQUEMENT" }, T0),
    ).rejects.toThrow(/Reliez d'abord le compte Google/);
    expect(calls).toEqual([]);
  });

  it("compte relié sans le droit sur les fiches : pas utilisable pour les avis", async () => {
    await linkGoogle(A.ctx, "code-noscope");
    expect(await getGoogleStatus(A.ctx)).toMatchObject({ hasToken: true, connected: false, businessScope: false });
    await expect(listGoogleLocations(A.ctx, T0, db, fake)).rejects.toThrow(/gestion des fiches/);
  });

  it("relié par le bouton « Se connecter avec Google » : jetons chiffrés, une seule connexion, personne qui a relié retenue", async () => {
    // Avis saisi à la main AVANT la connexion : sera rattaché, sans doublon.
    manualId = (
      await addReview(
        A.ctx,
        {
          establishmentId: est1,
          source: "google",
          reviewedOn: "2026-11-20",
          rating: 4,
          author: "Paul Martin",
          text: "Bien",
        },
        "2026-11-30",
      )
    ).id;
    expect((await linkGoogle()).email).toBe("bistrot@gmail.com");
    const rows = await db
      .select()
      .from(schema.integrationConnections)
      .where(
        and(
          eq(schema.integrationConnections.organizationId, A.ctx.organizationId),
          eq(schema.integrationConnections.provider, GOOGLE_ACCOUNT_PROVIDER),
        ),
      );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.secretEnc).toMatch(/^v1\./);
    expect(rows[0]!.secretEnc).not.toContain(REFRESH);
    expect(rows[0]!.publicConfig).toMatchObject({ connectedBy: A.userId, businessProfile: true });
    const st = await getGoogleStatus(A.ctx);
    expect(st).toMatchObject({ connected: true, status: "connected", account: "bistrot@gmail.com" });
    expect(JSON.stringify(st)).not.toContain("SECRET");
    const audits = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.organizationId, A.ctx.organizationId));
    expect(audits.map((a) => a.action)).toContain("connect.google_account");
    expect(JSON.stringify(audits)).not.toContain("SECRET");
  });

  it("jeton d'accès expiré : renouvelé par le jeton de rafraîchissement et enregistré chiffré ; réutilisé tant qu'il est valable", async () => {
    calls.length = 0;
    const before = (await gAccount(A.ctx.organizationId))!;
    const later = new Date(T0.getTime() + 2 * 3_600_000);
    expect((await listGoogleLocations(A.ctx, later, db, fake)).map((l) => l.locationName)).toEqual([LOC10, LOC11]);
    expect(calls[0]).toBe("POST oauth2.googleapis.com/token");
    const after = (await gAccount(A.ctx.organizationId))!;
    expect(after.secretEnc).not.toBe(before.secretEnc);
    expect(after.secretEnc).not.toContain(ACCESS_R);
    expect(readGoogleTokens(after.secretEnc)).toEqual({
      accessToken: ACCESS_R,
      refreshToken: REFRESH,
      expiresAt: new Date(later.getTime() + 3_600_000).toISOString(),
    });
    calls.length = 0;
    await listGoogleLocations(A.ctx, new Date(later.getTime() + 10 * 60_000), db, fake);
    expect(calls.filter((c) => c.includes("/token"))).toEqual([]);
  });

  it("choix de l'établissement Google : liste relue, aucune valeur libre, pas deux fois le même", async () => {
    expect((await listGoogleLocations(A.ctx, T0, db, fake)).map((l) => l.locationName)).toEqual([LOC10, LOC11]);
    await expect(setEstablishmentLocation(A.ctx, est1, "accounts/1/locations/999", T0, db, fake)).rejects.toThrow(
      /introuvable/,
    );
    await expect(setEstablishmentLocation(A.ctx, est1, "n'importe quoi", T0, db, fake)).rejects.toThrow(/invalide/);
    await expect(setEstablishmentLocation(B.ctx, est1, LOC10, T0, db, fake)).rejects.toThrow(PermissionDeniedError);
    await expect(setEstablishmentLocation({ ...A.ctx, role: "manager" }, est1, LOC10, T0, db, fake)).rejects.toThrow(
      PermissionDeniedError,
    );
    await setEstablishmentLocation(A.ctx, est1, LOC10, T0, db, fake);
    await expect(setEstablishmentLocation(A.ctx, est2, LOC10, T0, db, fake)).rejects.toThrow(/déjà relié/);
    await setEstablishmentLocation(A.ctx, est2, LOC11, T0, db, fake);
    expect((await getGoogleStatus(A.ctx)).establishments.find((e) => e.id === est1)).toMatchObject({
      location: LOC10,
      title: "Le Bistrot (Google)",
    });
  });
});

describe("synchronisation des avis", () => {
  it("idempotente, rattache l'avis saisi à la main, recopie la réponse Google, alertes 1 ★ / 2 ★ une seule fois", async () => {
    gReview(LOC10, 5, at("2026-10-01T12:00:00Z"), {
      reviewReply: { comment: "Merci beaucoup !", updateTime: "2026-10-02T09:00:00Z" },
    });
    const one = gReview(LOC10, 1, at("2026-11-30T07:00:00Z"));
    gReview(LOC10, 2, at("2026-11-29T18:00:00Z"));
    gReview(LOC10, 4, at("2026-11-20T10:00:00Z"), { reviewer: { displayName: "Paul Martin" }, comment: "Bien" });
    gReview(LOC10, 3, at("2026-11-25T10:00:00Z"), { reviewer: { displayName: "Anonyme", isAnonymous: true } });
    gReview(LOC10, 5, at("2026-11-25T10:00:00Z"), { starRating: "STAR_RATING_UNSPECIFIED" });
    const r1 = await syncGoogleReviews(A.ctx, est1, T0, db, fake);
    expect(r1).toMatchObject({ added: 4, linked: 1, updated: 0, errors: 1, scheduled: 0, error: null });
    const rows = await db.select().from(schema.reviews).where(eq(schema.reviews.establishmentId, est1));
    expect(rows).toHaveLength(5);
    expect(rows.find((r) => r.id === manualId)!.externalId).toBeTruthy();
    const replied = rows.find((r) => r.rating === 5)!;
    expect(replied).toMatchObject({ replyText: "Merci beaucoup !", replyOrigin: "google", source: "google" });
    expect(rows.find((r) => r.rating === 3)!.author).toBeNull();
    const notes = async () =>
      db
        .select()
        .from(schema.notifications)
        .where(
          and(
            eq(schema.notifications.organizationId, A.ctx.organizationId),
            inArray(schema.notifications.kind, ["avis_alerte", "avis_transmis"]),
          ),
        );
    const n1 = await notes();
    expect(n1.filter((n) => n.kind === "avis_alerte")).toHaveLength(1);
    expect(rows.find((r) => r.rating === 1)!.alertedAt).not.toBeNull();
    expect(n1.some((n) => n.kind === "avis_transmis")).toBe(true);
    // Deuxième passe : mêmes lignes, aucune nouvelle alerte, aucun audit inutile.
    const audits = async () =>
      (
        await db
          .select()
          .from(schema.auditLog)
          .where(
            and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "google.sync")),
          )
      ).length;
    const a1 = await audits();
    expect(await syncGoogleReviews(A.ctx, est1, T0, db, fake)).toMatchObject({ added: 0, updated: 0, linked: 0 });
    expect(await db.select().from(schema.reviews).where(eq(schema.reviews.establishmentId, est1))).toHaveLength(5);
    expect(await notes()).toHaveLength(n1.length);
    expect(await audits()).toBe(a1);
    // Avis modifié chez Google : mis à jour, sans nouvelle alerte.
    one.comment = "Finalement correct";
    one.starRating = "TWO";
    one.updateTime = "2026-11-30T07:30:00Z";
    expect(await syncGoogleReviews(A.ctx, est1, T0, db, fake)).toMatchObject({ added: 0, updated: 1 });
    expect(await reviewByExt(one.reviewId)).toMatchObject({ rating: 2, text: "Finalement correct" });
    expect(await notes()).toHaveLength(n1.length);
  });
});

describe("publication automatique", () => {
  const ENABLED = at("2026-11-30T08:30:00Z");

  it("activation : droits, confirmation saisie, refusée sans Google, isolation", async () => {
    expect((await getAutopublish(A.ctx, est1)).levels["5"]).toEqual({ enabled: false, delayMinutes: 60 });
    await expect(
      saveAutopublish(
        { ...A.ctx, role: "viewer" },
        est1,
        { levels: LEVELS({ 5: 1 }), confirmation: "PUBLIER AUTOMATIQUEMENT" },
        ENABLED,
      ),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      saveAutopublish(A.ctx, est1, { levels: LEVELS({ 5: 1 }), confirmation: "oui" }, ENABLED),
    ).rejects.toThrow(/PUBLIER AUTOMATIQUEMENT/);
    await expect(
      saveAutopublish(A.ctx, est1, { levels: LEVELS({ 5: 200 }), confirmation: "PUBLIER AUTOMATIQUEMENT" }, ENABLED),
    ).rejects.toThrow(/Délai/);
    await expect(
      saveAutopublish(B.ctx, est1, { levels: LEVELS({ 5: 1 }), confirmation: "PUBLIER AUTOMATIQUEMENT" }, ENABLED),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(getAutopublish(B.ctx, est1)).rejects.toThrow(PermissionDeniedError);
    await expect(
      saveAutopublish(
        { ...A.ctx, establishmentIds: [est2] },
        est1,
        { levels: LEVELS({ 5: 1 }), confirmation: "PUBLIER AUTOMATIQUEMENT" },
        ENABLED,
      ),
    ).rejects.toThrow(PermissionDeniedError);
    // Mot interdit dans la réponse prévue : activation impossible pour ce niveau.
    await saveReputationPolicy(A.ctx, { establishmentId: null, forbiddenWords: ["bistrot"] });
    await expect(
      saveAutopublish(A.ctx, est1, { levels: LEVELS({ 5: 1 }), confirmation: "PUBLIER AUTOMATIQUEMENT" }, ENABLED),
    ).rejects.toThrow(/mot interdit/);
    await saveReputationPolicy(A.ctx, { establishmentId: null, forbiddenWords: [] });
    // Établissement sans fiche Google : refus.
    const co = await db.select().from(schema.establishments).where(eq(schema.establishments.id, est1));
    const est3 = (await createEstablishment(A.ctx, { companyId: co[0]!.companyId, name: "Sans Google" })).id;
    await expect(
      saveAutopublish(A.ctx, est3, { levels: LEVELS({ 5: 1 }), confirmation: "PUBLIER AUTOMATIQUEMENT" }, ENABLED),
    ).rejects.toThrow(/établissement Google/);
    const r = await saveAutopublish(
      { ...A.ctx, role: "manager" },
      est1,
      { levels: LEVELS({ 5: 1, 3: 48, 1: 48 }), confirmation: "publier automatiquement" },
      ENABLED,
    );
    expect(r.newlyEnabled.sort()).toEqual([1, 3, 5]); // 1 ★ : coché par le porteur, publiée seule aussi (v0.698.0)
    // Désactiver ne demande aucune confirmation.
    await saveAutopublish(A.ctx, est2, { levels: LEVELS({}) }, ENABLED);
  });

  it("par note : seuls les niveaux activés, délai respecté, jamais l'historique, texte du moteur de modèles", async () => {
    calls.length = 0;
    const n5 = gReview(LOC10, 5, at("2026-11-30T09:00:00Z"), { reviewer: { displayName: "Marie Dupont" } });
    const n4 = gReview(LOC10, 4, at("2026-11-30T09:00:00Z"));
    const n1 = gReview(LOC10, 3, at("2026-11-30T09:05:00Z"));
    const old5 = gReview(LOC10, 5, at("2026-11-30T08:10:00Z")); // créé avant l'activation : jamais publié
    const now = at("2026-11-30T09:10:00Z");
    expect(await syncGoogleReviews(A.ctx, est1, now, db, fake)).toMatchObject({ added: 4, scheduled: 2, blocked: 0 });
    expect(await pubOf(n4.reviewId)).toBeUndefined();
    expect(await pubOf(old5.reviewId)).toBeUndefined();
    const p5 = (await pubOf(n5.reviewId))!;
    expect(p5).toMatchObject({ status: "scheduled", scheduledFor: new Date(now.getTime() + 3_600_000) });
    expect(p5.text).toMatch(/^Bonjour Marie,/);
    expect(p5.text).toMatch(/L'équipe du Bistrot$/);
    expect((await pubOf(n1.reviewId))!.scheduledFor).toEqual(new Date(now.getTime() + 48 * 3_600_000));
    // Avant le délai : rien.
    await publishDueReplies(A.ctx.organizationId, at("2026-11-30T09:50:00Z"), db, fake);
    expect(puts()).toBe(0);
    const r = await publishDueReplies(A.ctx.organizationId, at("2026-11-30T10:11:00Z"), db, fake);
    expect(r.published).toBe(1);
    expect(puts()).toBe(1);
    expect(calls.filter((c) => c.startsWith("PUT"))[0]).toBe(`PUT mybusiness.googleapis.com/v4/${n5.name}/reply`);
    expect(await pubOf(n5.reviewId)).toMatchObject({ status: "published", googleReplyState: "PUBLISHED", attempts: 1 });
    expect(await reviewByExt(n5.reviewId)).toMatchObject({
      replyOrigin: "auto",
      replyText: p5.text,
      repliedBy: A.userId,
    });
    expect(n5.reviewReply?.comment).toBe(p5.text);
    // La synchronisation suivante ne republie pas et n'écrase rien.
    await syncGoogleReviews(A.ctx, est1, at("2026-11-30T10:40:00Z"), db, fake);
    await publishDueReplies(A.ctx.organizationId, at("2026-11-30T10:45:00Z"), db, fake);
    expect(puts()).toBe(1);
  });

  it("avis dans une autre langue : réponse dans cette langue, programmée sans relecture ; les anciennes attentes repartent", async () => {
    calls.length = 0;
    const now = at("2026-12-01T10:00:00Z");
    const it5 = gReview(LOC10, 5, at("2026-12-01T09:50:00Z"), {
      reviewer: { displayName: "Giulia Neri" },
      comment: "Ottima cucina, camerieri gentilissimi, torneremo",
    });
    const grave = gReview(LOC10, 5, at("2026-12-01T09:51:00Z"), {
      comment: "Ottima cucina ma mi hanno rubato la borsa",
    });
    expect(await syncGoogleReviews(A.ctx, est1, now, db, fake)).toMatchObject({ added: 2, scheduled: 1, blocked: 1 });
    expect(await pubOf(it5.reviewId)).toMatchObject({ status: "scheduled", lastError: null });
    expect((await pubOf(it5.reviewId))!.text).toMatch(/^Buongiorno Giulia,/);
    expect((await pubOf(grave.reviewId))!.lastError).toMatch(/^À relire/);

    // Réponse retenue par l'ancienne règle : réécrite et programmée au passage suivant ; le fait grave attend toujours.
    const P = schema.reviewPublications;
    const old = "À relire : avis en anglais, réponse en français.";
    for (const r of [it5, grave])
      await db
        .update(P)
        .set({ status: "blocked", text: "Bonjour", scheduledFor: null, nextAttemptAt: null, lastError: old })
        .where(eq(P.id, (await pubOf(r.reviewId))!.id));
    const later = at("2026-12-01T10:10:00Z");
    expect(await syncGoogleReviews(A.ctx, est1, later, db, fake)).toMatchObject({ added: 0, scheduled: 1 });
    expect(await pubOf(it5.reviewId)).toMatchObject({
      status: "scheduled",
      lastError: null,
      scheduledFor: new Date(later.getTime() + 3_600_000),
    });
    expect((await pubOf(it5.reviewId))!.text).toMatch(/^Buongiorno Giulia,/);
    expect(await pubOf(grave.reviewId)).toMatchObject({ status: "blocked" });
    expect((await pubOf(grave.reviewId))!.lastError).not.toBe(old);
    expect(puts()).toBe(0);
    await db.delete(P).where(inArray(P.id, [(await pubOf(it5.reviewId))!.id, (await pubOf(grave.reviewId))!.id]));
  });

  it("avis récent d'abord noté à la main : rattaché, et répondu tout seul sauf s'il a déjà une réponse", async () => {
    const now = at("2026-12-01T10:20:00Z");
    const byHand = (author: string) =>
      addReview(
        A.ctx,
        {
          establishmentId: est1,
          source: "google",
          reviewedOn: "2026-12-01",
          rating: 5,
          author,
          text: "Très bon repas",
        },
        "2026-12-01",
      );
    const seen = await byHand("Lina Morel");
    const done = await byHand("Hugo Petit");
    await db
      .update(schema.reviews)
      .set({ replyText: "Merci Hugo !", repliedAt: now })
      .where(eq(schema.reviews.id, done.id));
    const [a, b] = ["Lina Morel", "Hugo Petit"].map((displayName) =>
      gReview(LOC10, 5, at("2026-12-01T10:15:00Z"), { reviewer: { displayName }, comment: "Très bon repas" }),
    );
    expect(await syncGoogleReviews(A.ctx, est1, now, db, fake)).toMatchObject({ added: 0, linked: 2, scheduled: 1 });
    expect((await reviewByExt(a!.reviewId)).id).toBe(seen.id);
    expect(await pubOf(a!.reviewId)).toMatchObject({ status: "scheduled", rating: 5 });
    expect(await pubOf(b!.reviewId)).toBeUndefined();
    await db.delete(schema.reviews).where(inArray(schema.reviews.id, [seen.id, done.id]));
    store.set(
      LOC10,
      store.get(LOC10)!.filter((r) => r !== a && r !== b),
    );
  });

  it("mot interdit ajouté après la programmation : bloqué, alerte, 0 PUT ; programmé avec un mot interdit : bloqué d'emblée", async () => {
    calls.length = 0;
    await saveReputationPolicy(A.ctx, { establishmentId: null, forbiddenWords: ["bistrot"] });
    const due = at("2026-12-02T09:20:00Z");
    const r = await publishDueReplies(A.ctx.organizationId, due, db, fake);
    expect(r.blocked).toBe(1);
    expect(puts()).toBe(0);
    const blocked = (
      await db.select().from(schema.reviewPublications).where(eq(schema.reviewPublications.status, "blocked"))
    )[0]!;
    expect(blocked.blockedWords).toEqual(["bistrot"]);
    const alert = await db
      .select()
      .from(schema.notifications)
      .where(
        and(
          eq(schema.notifications.userId, A.userId),
          eq(schema.notifications.title, "Réponse automatique bloquée : Le Bistrot"),
        ),
      );
    expect(alert.length).toBeGreaterThanOrEqual(1);
    const nb = gReview(LOC10, 5, at("2026-12-02T09:25:00Z"));
    expect(await syncGoogleReviews(A.ctx, est1, at("2026-12-02T09:30:00Z"), db, fake)).toMatchObject({
      added: 1,
      scheduled: 0,
      blocked: 1,
    });
    expect(await pubOf(nb.reviewId)).toMatchObject({ status: "blocked", blockedWords: ["bistrot"] });
    await publishDueReplies(A.ctx.organizationId, at("2026-12-02T12:00:00Z"), db, fake);
    expect(puts()).toBe(0);
    // Une personne corrige : la réponse modifiée sans mot interdit redevient prévue.
    await expect(editScheduledReply(A.ctx, (await reviewByExt(nb.reviewId)).id, "Merci au Bistrot !")).rejects.toThrow(
      /mot interdit/,
    );
    await editScheduledReply(
      A.ctx,
      (await reviewByExt(nb.reviewId)).id,
      "Merci pour votre visite, à bientôt !",
      at("2026-12-02T12:00:00Z"),
    );
    expect(await pubOf(nb.reviewId)).toMatchObject({ status: "scheduled", blockedWords: null });
    await saveReputationPolicy(A.ctx, { establishmentId: null, forbiddenWords: [] });
    await publishDueReplies(A.ctx.organizationId, at("2026-12-02T12:01:00Z"), db, fake);
    expect(await pubOf(nb.reviewId)).toMatchObject({ status: "published" });
    expect(puts()).toBe(1);
  });

  it("arrêt d'urgence : aucun PUT ; la reprise publie", async () => {
    calls.length = 0;
    await saveAutopublish(
      A.ctx,
      est1,
      { levels: LEVELS({ 5: 0, 3: 48 }), confirmation: "" },
      at("2026-12-03T08:00:00Z"),
    );
    const s = gReview(LOC10, 5, at("2026-12-03T09:00:00Z"));
    await syncGoogleReviews(A.ctx, est1, at("2026-12-03T09:05:00Z"), db, fake);
    await setPaused(A.ctx, true, "Vérification");
    expect(await publishDueReplies(A.ctx.organizationId, at("2026-12-03T09:10:00Z"), db, fake)).toMatchObject({
      paused: true,
      published: 0,
    });
    expect(puts()).toBe(0);
    await setPaused(A.ctx, false, null);
    expect((await publishDueReplies(A.ctx.organizationId, at("2026-12-03T09:11:00Z"), db, fake)).published).toBe(1);
    expect(await pubOf(s.reviewId)).toMatchObject({ status: "published" });
  });

  it("jamais deux publications : passes parallèles, réponse déjà sur Google, réponse locale", async () => {
    calls.length = 0;
    const a = gReview(LOC10, 5, at("2026-12-04T09:00:00Z"));
    const b = gReview(LOC10, 5, at("2026-12-04T09:00:00Z"));
    const c = gReview(LOC10, 5, at("2026-12-04T09:00:00Z"));
    await syncGoogleReviews(A.ctx, est1, at("2026-12-04T09:05:00Z"), db, fake);
    // b : le propriétaire a répondu directement sur Google entre-temps ; c : réponse saisie dans ALTAIR.
    b.reviewReply = { comment: "Réponse du propriétaire", updateTime: "2026-12-04T09:06:00Z" };
    await saveReply(A.ctx, (await reviewByExt(c.reviewId)).id, "Merci, réponse saisie à la main");
    expect(await pubOf(c.reviewId)).toMatchObject({ status: "cancelled" });
    const now = at("2026-12-04T09:10:00Z");
    await Promise.all([
      publishDueReplies(A.ctx.organizationId, now, db, fake),
      publishDueReplies(A.ctx.organizationId, now, db, fake),
    ]);
    expect(puts()).toBe(1);
    expect(calls.filter((x) => x.startsWith("PUT"))[0]).toContain(a.reviewId);
    expect(await pubOf(b.reviewId)).toMatchObject({
      status: "skipped",
      lastError: expect.stringMatching(/déjà présente sur Google/),
    });
    expect(b.reviewReply.comment).toBe("Réponse du propriétaire");
    expect(await reviewByExt(b.reviewId)).toMatchObject({
      replyText: "Réponse du propriétaire",
      replyOrigin: "google",
    });
  });

  it("nouveaux essais : 500 puis succès ; 400 définitif ; 5 échecs au plus", async () => {
    calls.length = 0;
    const a = gReview(LOC10, 5, at("2026-12-05T09:00:00Z"));
    await syncGoogleReviews(A.ctx, est1, at("2026-12-05T09:01:00Z"), db, fake);
    putFailures.push(500);
    await publishDueReplies(A.ctx.organizationId, at("2026-12-05T09:02:00Z"), db, fake);
    expect(await pubOf(a.reviewId)).toMatchObject({
      status: "failed",
      attempts: 1,
      nextAttemptAt: at("2026-12-05T09:17:00Z"),
    });
    await publishDueReplies(A.ctx.organizationId, at("2026-12-05T09:10:00Z"), db, fake);
    expect(puts()).toBe(1);
    await publishDueReplies(A.ctx.organizationId, at("2026-12-05T09:18:00Z"), db, fake);
    expect(await pubOf(a.reviewId)).toMatchObject({ status: "published", attempts: 2 });

    const b = gReview(LOC10, 5, at("2026-12-06T09:00:00Z"));
    await syncGoogleReviews(A.ctx, est1, at("2026-12-06T09:01:00Z"), db, fake);
    putFailures.push(400);
    await publishDueReplies(A.ctx.organizationId, at("2026-12-06T09:02:00Z"), db, fake);
    expect(await pubOf(b.reviewId)).toMatchObject({ status: "failed", attempts: 1, nextAttemptAt: null });
    await publishDueReplies(A.ctx.organizationId, at("2026-12-06T20:00:00Z"), db, fake);
    expect(await pubOf(b.reviewId)).toMatchObject({ attempts: 1 });

    const c = gReview(LOC10, 5, at("2026-12-07T08:00:00Z"));
    await syncGoogleReviews(A.ctx, est1, at("2026-12-07T08:01:00Z"), db, fake);
    putFailures.push(503, 503, 503, 503, 503, 503);
    const before = puts();
    for (const h of ["08:02", "08:20", "09:30", "13:40", "20:50", "21:00"])
      await publishDueReplies(A.ctx.organizationId, at(`2026-12-07T${h}:00Z`), db, fake);
    // 4 essais (15 min, 1 h, 4 h d’attente) ; le 5e est dû 12 h après le 4e, hors de la passe de 21 h 50 (Paris).
    expect(puts() - before).toBe(4);
    putFailures.length = 0;
    putFailures.push(503, 503);
    await publishDueReplies(A.ctx.organizationId, at("2026-12-08T09:00:00Z"), db, fake);
    await publishDueReplies(A.ctx.organizationId, at("2026-12-09T09:00:00Z"), db, fake);
    expect(puts() - before).toBe(5);
    expect(await pubOf(c.reviewId)).toMatchObject({ status: "failed", attempts: 5, nextAttemptAt: null });
    putFailures.length = 0;
  });

  it("actions d'une personne : annuler, publier au prochain passage ; isolation entre organisations", async () => {
    calls.length = 0;
    await saveAutopublish(A.ctx, est1, { levels: LEVELS({ 5: 6 }), confirmation: "" }, at("2026-12-10T08:00:00Z"));
    const a = gReview(LOC10, 5, at("2026-12-10T09:00:00Z"));
    const b = gReview(LOC10, 5, at("2026-12-10T09:00:00Z"));
    await syncGoogleReviews(A.ctx, est1, at("2026-12-10T09:01:00Z"), db, fake);
    const ida = (await reviewByExt(a.reviewId)).id,
      idb = (await reviewByExt(b.reviewId)).id;
    await expect(cancelScheduledReply(B.ctx, ida)).rejects.toThrow(/Aucune publication/);
    await expect(publishNow({ ...A.ctx, role: "viewer" }, ida)).rejects.toThrow(PermissionDeniedError);
    await expect(publishNow({ ...A.ctx, establishmentIds: [est2] }, ida)).rejects.toThrow(PermissionDeniedError);
    await cancelScheduledReply(A.ctx, ida);
    // Texte réécrit par un collègue depuis l'affichage : rien ne part sans relecture.
    const lue = versionTexte(
      (await db.select().from(schema.reviewPublications).where(eq(schema.reviewPublications.reviewId, idb)))[0]!.text,
    );
    await expect(publishNow(A.ctx, idb, at("2026-12-10T09:02:00Z"), db, versionTexte("ancien texte"))).rejects.toThrow(
      CHANGE_AVANT_ENVOI,
    );
    await publishNow(A.ctx, idb, at("2026-12-10T09:02:00Z"), db, lue);
    await publishDueReplies(B.ctx.organizationId, at("2026-12-10T09:03:00Z"), db, fake);
    expect(puts()).toBe(0);
    await publishDueReplies(A.ctx.organizationId, at("2026-12-10T09:03:00Z"), db, fake);
    expect(puts()).toBe(1);
    expect(await pubOf(a.reviewId)).toMatchObject({ status: "cancelled" });
    expect(await pubOf(b.reviewId)).toMatchObject({ status: "published" });
    await expect(syncGoogleReviews(B.ctx, est1, T0, db, fake)).rejects.toThrow(PermissionDeniedError);
    expect((await getGoogleStatus(B.ctx)).connected).toBe(false);
    expect(
      await db
        .select()
        .from(schema.reviewPublications)
        .where(eq(schema.reviewPublications.organizationId, B.ctx.organizationId)),
    ).toHaveLength(0);
    void estB;
  });

  it("note modifiée chez Google : la réponse prévue pour l'ancienne note n'est jamais publiée, elle est refaite pour la nouvelle", async () => {
    calls.length = 0;
    await saveAutopublish(
      A.ctx,
      est1,
      { levels: LEVELS({ 5: 1, 3: 48 }), confirmation: "PUBLIER AUTOMATIQUEMENT" },
      at("2026-12-10T10:30:00Z"),
    );
    // x : modifié 5 ★ → 3 ★ puis synchronisé avant l'heure de publication.
    const x = gReview(LOC10, 5, at("2026-12-10T11:00:00Z"));
    await syncGoogleReviews(A.ctx, est1, at("2026-12-10T11:01:00Z"), db, fake);
    const before = (await pubOf(x.reviewId))!;
    expect(before).toMatchObject({ status: "scheduled", rating: 5 });
    x.starRating = "THREE";
    x.comment = "Finalement très déçu";
    x.updateTime = "2026-12-10T11:30:00Z";
    expect(await syncGoogleReviews(A.ctx, est1, at("2026-12-10T11:31:00Z"), db, fake)).toMatchObject({
      updated: 1,
      scheduled: 1,
    });
    const after = (await pubOf(x.reviewId))!;
    expect(after).toMatchObject({ status: "scheduled", rating: 3, scheduledFor: at("2026-12-12T11:31:00Z") });
    expect(after.text).not.toBe(before.text);
    // y : modifié chez Google APRÈS la dernière synchronisation : la relecture avant publication l'arrête.
    const y = gReview(LOC10, 5, at("2026-12-10T11:40:00Z"));
    await syncGoogleReviews(A.ctx, est1, at("2026-12-10T11:41:00Z"), db, fake);
    y.starRating = "THREE";
    y.updateTime = "2026-12-10T12:00:00Z";
    await publishDueReplies(A.ctx.organizationId, at("2026-12-10T12:45:00Z"), db, fake);
    expect(puts()).toBe(0);
    expect(await pubOf(y.reviewId)).toMatchObject({
      status: "failed",
      rating: 5,
      lastError: expect.stringMatching(/Note modifiée sur Google/),
    });
    expect(await syncGoogleReviews(A.ctx, est1, at("2026-12-10T12:50:00Z"), db, fake)).toMatchObject({
      updated: 1,
      scheduled: 1,
    });
    expect(await pubOf(y.reviewId)).toMatchObject({ status: "scheduled", rating: 3, attempts: 0 });
    // Dans ALTAIR, une note qui ne correspond plus (course avec la synchronisation) : annulée, rien publié.
    const z = gReview(LOC10, 5, at("2026-12-10T12:55:00Z"));
    await syncGoogleReviews(A.ctx, est1, at("2026-12-10T12:56:00Z"), db, fake);
    await db.update(schema.reviews).set({ rating: 3 }).where(eq(schema.reviews.externalId, z.reviewId));
    await publishDueReplies(A.ctx.organizationId, at("2026-12-10T14:00:00Z"), db, fake);
    expect(puts()).toBe(0);
    expect(await pubOf(z.reviewId)).toMatchObject({
      status: "cancelled",
      lastError: expect.stringMatching(/Note de l'avis modifiée/),
    });
    const acts = (
      await db
        .select({ a: schema.auditLog.action })
        .from(schema.auditLog)
        .where(eq(schema.auditLog.organizationId, A.ctx.organizationId))
    ).map((r) => r.a);
    expect(acts).toContain("review.autopublish_rating_changed");
  });

  it("note passée d'un niveau sans réponse automatique (4 ★) à un niveau qui en a une (5 ★) : réponse prévue", async () => {
    const r = gReview(LOC10, 4, at("2026-12-10T14:10:00Z"));
    await syncGoogleReviews(A.ctx, est1, at("2026-12-10T14:11:00Z"), db, fake);
    expect(await pubOf(r.reviewId)).toBeUndefined();
    r.starRating = "FIVE";
    r.updateTime = "2026-12-10T14:20:00Z";
    expect(await syncGoogleReviews(A.ctx, est1, at("2026-12-10T14:21:00Z"), db, fake)).toMatchObject({
      updated: 1,
      scheduled: 1,
    });
    expect(await pubOf(r.reviewId)).toMatchObject({ status: "scheduled", rating: 5 });
    await db.delete(schema.reviews).where(eq(schema.reviews.externalId, r.reviewId));
    store.set(
      LOC10,
      store.get(LOC10)!.filter((x) => x !== r),
    );
  });

  it("note changée après la réponse d'une personne : son texte reste à relire, avec une alerte ; avis confié : rien ne part (tour 73)", async () => {
    const r = gReview(LOC10, 3, at("2026-12-10T14:10:00Z"));
    const c = gReview(LOC10, 4, at("2026-12-10T14:10:00Z"));
    await syncGoogleReviews(A.ctx, est1, at("2026-12-10T14:11:00Z"), db, fake);
    const idOf = async (ext: string) =>
      (await db.select({ id: schema.reviews.id }).from(schema.reviews).where(eq(schema.reviews.externalId, ext)))[0]!
        .id;
    const id = await idOf(r.reviewId);
    await editScheduledReply(A.ctx, id, "Merci Nadia, je vous appelle demain.", at("2026-12-10T14:12:00Z"));
    await db
      .update(schema.reviews)
      .set({ assignedTo: A.ctx.userId, assignedAt: at("2026-12-10T14:12:00Z"), assignedBy: A.ctx.userId })
      .where(eq(schema.reviews.externalId, c.reviewId));
    r.starRating = "FOUR"; // niveau sans réponse automatique
    c.starRating = "FIVE"; // niveau qui en a une
    r.updateTime = c.updateTime = "2026-12-10T14:20:00Z";
    expect(await syncGoogleReviews(A.ctx, est1, at("2026-12-10T14:21:00Z"), db, fake)).toMatchObject({
      updated: 2,
      scheduled: 0,
    });
    expect(await pubOf(r.reviewId)).toMatchObject({
      status: "blocked",
      rating: 4,
      text: "Merci Nadia, je vous appelle demain.",
      lastError: "À relire : le client a changé sa note (3 ★ → 4 ★).",
    });
    const told = await db
      .select({ body: schema.notifications.body })
      .from(schema.notifications)
      .where(eq(schema.notifications.href, `/reputation/${id}`));
    expect(told.some((n) => /a changé sa note \(3 ★ → 4 ★\)/.test(n.body ?? ""))).toBe(true);
    expect(await pubOf(c.reviewId)).toBeUndefined();
    await db.delete(schema.reviews).where(inArray(schema.reviews.externalId, [r.reviewId, c.reviewId]));
    store.set(
      LOC10,
      store.get(LOC10)!.filter((x) => x !== r && x !== c),
    );
  });

  it("réponse enregistrée dans ALTAIR pendant la publication : jamais écrasée, rien publié ; saisie refusée pendant l'appel", async () => {
    calls.length = 0;
    const w = gReview(LOC10, 5, at("2026-12-10T15:00:00Z"));
    await syncGoogleReviews(A.ctx, est1, at("2026-12-10T15:01:00Z"), db, fake);
    const id = (await reviewByExt(w.reviewId)).id;
    // Pendant la relecture chez Google, une réponse arrive dans ALTAIR.
    const racing: GoogleFetcher = async (url, init) => {
      if (init.method === "GET" && url.includes(`/reviews/${w.reviewId}`))
        await db
          .update(schema.reviews)
          .set({ replyText: "Réponse du gérant", replyOrigin: "manuel" })
          .where(eq(schema.reviews.id, id));
      return fake(url, init);
    };
    await publishDueReplies(A.ctx.organizationId, at("2026-12-10T16:05:00Z"), db, racing);
    expect(puts()).toBe(0);
    expect(await pubOf(w.reviewId)).toMatchObject({ status: "skipped" });
    expect(await reviewByExt(w.reviewId)).toMatchObject({ replyText: "Réponse du gérant", replyOrigin: "manuel" });
    // Publication en cours : la saisie d'une réponse est refusée (pas d'annulation silencieuse).
    await db
      .update(schema.reviewPublications)
      .set({ status: "publishing" })
      .where(eq(schema.reviewPublications.reviewId, id));
    await expect(saveReply(A.ctx, id, "Autre réponse du gérant")).rejects.toThrow(/en cours de publication/);
    await db
      .update(schema.reviewPublications)
      .set({ status: "skipped" })
      .where(eq(schema.reviewPublications.reviewId, id));
  });

  it("démonstration : publication due et connexion présentes, jamais de publication ni d'appel", async () => {
    const co = await createCompany(D.ctx, { legalName: "Démo SAS" });
    const estD = (await createEstablishment(D.ctx, { companyId: co.id, name: "Démo" })).id;
    await db.insert(schema.integrationConnections).values([
      {
        organizationId: D.ctx.organizationId,
        establishmentId: null,
        provider: GOOGLE_ACCOUNT_PROVIDER,
        status: "connected",
        secretEnc: sealGoogleTokens({ accessToken: ACCESS, refreshToken: REFRESH, expiresAt: "2030-01-01T00:00:00Z" }),
        publicConfig: { connectedBy: D.userId, connectedAt: "2026-11-01T00:00:00Z", businessProfile: true },
      },
      {
        organizationId: D.ctx.organizationId,
        establishmentId: estD,
        provider: "google_business",
        status: "connected",
        publicConfig: { accountName: "accounts/9", locationName: "accounts/9/locations/90", title: "Démo" },
      },
    ]);
    await db.insert(schema.reviewAutopublish).values({
      establishmentId: estD,
      organizationId: D.ctx.organizationId,
      levels: LEVELS({ 5: 0 }) as never,
      enabledBy: D.userId,
      enabledAt: at("2026-11-01T00:00:00Z"),
      updatedBy: D.userId,
    });
    const [rv] = await db
      .insert(schema.reviews)
      .values({
        organizationId: D.ctx.organizationId,
        establishmentId: estD,
        source: "google",
        reviewedOn: "2026-12-10",
        rating: 5,
        author: "Démo",
        text: "Super",
        fingerprint: "google:demo1",
        externalId: "demo1",
        externalName: "accounts/9/locations/90/reviews/demo1",
        externalUpdatedAt: at("2026-12-10T09:00:00Z"),
        createdBy: D.userId,
      })
      .returning();
    await db.insert(schema.reviewPublications).values({
      organizationId: D.ctx.organizationId,
      establishmentId: estD,
      reviewId: rv!.id,
      rating: 5,
      text: "Merci !",
      status: "scheduled",
      scheduledFor: at("2026-12-10T09:00:00Z"),
      nextAttemptAt: at("2026-12-10T09:00:00Z"),
    });
    calls.length = 0;
    expect(await publishDueReplies(D.ctx.organizationId, at("2026-12-10T10:00:00Z"), db, fake)).toMatchObject({
      demo: true,
      published: 0,
    });
    expect(calls).toEqual([]);
    expect(
      (await db.select().from(schema.reviewPublications).where(eq(schema.reviewPublications.reviewId, rv!.id)))[0],
    ).toMatchObject({ status: "scheduled", attempts: 0 });
    // Programmation : rien pour une organisation de démonstration.
    const [rv2] = await db
      .insert(schema.reviews)
      .values({
        organizationId: D.ctx.organizationId,
        establishmentId: estD,
        source: "google",
        reviewedOn: "2026-12-10",
        rating: 5,
        author: "Démo 2",
        text: "Bien",
        fingerprint: "google:demo2",
        externalId: "demo2",
        createdBy: D.userId,
      })
      .returning();
    const sch = await db.transaction((tx) =>
      scheduleAutoReplies(
        tx,
        D.ctx,
        estD,
        [
          {
            id: rv2!.id,
            rating: 5,
            author: "Démo 2",
            text: "Bien",
            createdAt: at("2026-12-10T09:30:00Z"),
            hasReply: false,
          },
        ],
        at("2026-12-10T10:00:00Z"),
      ),
    );
    expect(sch).toEqual({ scheduled: 0, blocked: 0 });
    expect(
      await db.select().from(schema.reviewPublications).where(eq(schema.reviewPublications.reviewId, rv2!.id)),
    ).toHaveLength(0);
  });

  it("planificateur : synchronise puis publie, organisations isolées", async () => {
    calls.length = 0;
    const a = gReview(LOC10, 5, at("2026-12-11T09:00:00Z"));
    await saveAutopublish(A.ctx, est1, { levels: LEVELS({ 5: 0 }), confirmation: "" }, at("2026-12-11T08:00:00Z"));
    const r = await runGoogleReviews(at("2026-12-11T09:30:00Z"), db, fake);
    expect(r).toMatchObject({ orgs: 1, published: 1 }); // l'organisation de démonstration connectée n'est jamais parcourue
    expect(await pubOf(a.reviewId)).toMatchObject({ status: "published" });
  });

  it("un avis client, une seule alerte ; plusieurs réponses retenues dans la même lecture, une seule aussi (C16-299)", async () => {
    const N = schema.notifications;
    const bell = async (since: Date) =>
      (
        await db
          .select({ title: N.title, href: N.href, readAt: N.readAt })
          .from(N)
          .where(and(eq(N.userId, A.userId), eq(N.kind, "avis_alerte"), gt(N.createdAt, since)))
      ).map((n) => ({ title: n.title, href: n.href, read: !!n.readAt }));
    let start = new Date();
    const un = gReview(LOC10, 1, at("2026-12-11T09:40:00Z"));
    await runGoogleReviews(at("2026-12-11T09:55:00Z"), db, fake);
    // Réponse retenue : son alerte répétait celle de l'avis, vers la même page.
    expect((await pubOf(un.reviewId))!.status).toBe("blocked");
    expect(await bell(start)).toEqual([
      { title: "Avis 1 ★ reçu : Le Bistrot", href: `/reputation/${(await reviewByExt(un.reviewId)).id}`, read: false },
    ]);

    process.env.ALTAIR_REVIEW_ALERTS = "0";
    try {
      start = new Date();
      for (const m of [5, 6, 7]) gReview(LOC10, 1, at(`2026-12-11T10:0${m}:00Z`));
      await runGoogleReviews(at("2026-12-11T10:12:00Z"), db, fake);
      const list = { title: "3 avis à relire : Le Bistrot", href: `/reputation?e=${est1}&f=a_repondre` };
      expect(await bell(start)).toEqual([{ ...list, read: false }]);
      await settleSolvedAlerts();
      expect(await bell(start)).toEqual([{ ...list, read: false }]);
      // Plus aucune réponse retenue : l'alerte se règle seule.
      const P = schema.reviewPublications;
      const held = (await db.select({ id: P.id }).from(P).where(eq(P.status, "blocked"))).map((p) => p.id);
      await db.update(P).set({ status: "cancelled" }).where(inArray(P.id, held));
      await settleSolvedAlerts();
      expect(await bell(start)).toEqual([{ ...list, read: true }]);
      await db.update(P).set({ status: "blocked" }).where(inArray(P.id, held));
    } finally {
      process.env.ALTAIR_REVIEW_ALERTS = "1";
    }
  });

  it("planificateur : accès arrêté, aucun avis lu ni réponse publiée ; un avis reçu entre-temps prévient à la réouverture (C16-165)", async () => {
    calls.length = 0;
    const quand = at("2026-12-11T10:30:00Z");
    const a = gReview(LOC10, 1, at("2026-12-11T10:00:00Z"));
    await accesArrete(A.ctx.organizationId, true);
    expect(await runGoogleReviews(quand, db, fake)).toMatchObject({ orgs: 0, synced: 0, published: 0 });
    expect(calls).toEqual([]);
    await accesArrete(A.ctx.organizationId, false);
    expect(await runGoogleReviews(quand, db, fake)).toMatchObject({ orgs: 1, added: 1 });
    const [avis] = await db.select().from(schema.reviews).where(eq(schema.reviews.externalId, a.reviewId));
    const cloche = await db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.href, `/reputation/${avis!.id}`));
    expect(cloche.length).toBeGreaterThan(0);
  });

  it("planificateur : la personne qui a connecté Google n'a plus accès à tous les établissements → synchronisation arrêtée, visible", async () => {
    calls.length = 0;
    await db
      .update(schema.memberships)
      .set({ allEstablishments: false })
      .where(and(eq(schema.memberships.userId, A.userId), eq(schema.memberships.organizationId, A.ctx.organizationId)));
    const r = await runGoogleReviews(at("2026-12-11T12:00:00Z"), db, fake);
    expect(r).toMatchObject({ orgs: 1, synced: 0, published: 0 });
    expect(calls).toEqual([]);
    expect(await getGoogleStatus(A.ctx)).toMatchObject({
      status: "error",
      lastError: expect.stringMatching(/plus les droits/),
    });
    const stops = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.action, "google.sync_stopped"),
        ),
      );
    expect(stops.length).toBeGreaterThanOrEqual(1);
    await db
      .update(schema.memberships)
      .set({ allEstablishments: true })
      .where(and(eq(schema.memberships.userId, A.userId), eq(schema.memberships.organizationId, A.ctx.organizationId)));
    await db
      .update(schema.integrationConnections)
      .set({ status: "connected", lastError: null })
      .where(
        and(
          eq(schema.integrationConnections.organizationId, A.ctx.organizationId),
          eq(schema.integrationConnections.provider, GOOGLE_ACCOUNT_PROVIDER),
        ),
      );
  });

  it("organisation sans compte Google relié : ignorée par le planificateur (fiche et publication due présentes)", async () => {
    await db.insert(schema.integrationConnections).values({
      organizationId: B.ctx.organizationId,
      establishmentId: estB,
      provider: "google_business",
      status: "connected",
      publicConfig: { accountName: "accounts/2", locationName: LOC20, title: "Ailleurs" },
    });
    await db.insert(schema.reviewAutopublish).values({
      establishmentId: estB,
      organizationId: B.ctx.organizationId,
      levels: LEVELS({ 5: 0 }) as never,
      enabledBy: B.userId,
      enabledAt: at("2026-11-01T00:00:00Z"),
      updatedBy: B.userId,
    });
    const [rv] = await db
      .insert(schema.reviews)
      .values({
        organizationId: B.ctx.organizationId,
        establishmentId: estB,
        source: "google",
        reviewedOn: "2026-12-11",
        rating: 5,
        author: "B",
        text: "Bien",
        fingerprint: "google:b-old",
        externalId: "b-old",
        externalName: `${LOC20}/reviews/b-old`,
        externalUpdatedAt: at("2026-12-11T09:00:00Z"),
        createdBy: B.userId,
      })
      .returning();
    await db.insert(schema.reviewPublications).values({
      organizationId: B.ctx.organizationId,
      establishmentId: estB,
      reviewId: rv!.id,
      rating: 5,
      text: "Merci !",
      status: "scheduled",
      scheduledFor: at("2026-12-11T09:00:00Z"),
      nextAttemptAt: at("2026-12-11T09:00:00Z"),
    });
    calls.length = 0;
    authUsed.length = 0;
    expect(await runGoogleReviews(at("2026-12-11T13:00:00Z"), db, fake)).toMatchObject({ orgs: 1 });
    expect(authUsed.filter((x) => x.startsWith("2 ") || x.includes("accounts/2"))).toEqual([]);
    expect(
      (await db.select().from(schema.reviewPublications).where(eq(schema.reviewPublications.reviewId, rv!.id)))[0],
    ).toMatchObject({ status: "scheduled", attempts: 0 });
    await expect(syncGoogleReviews(B.ctx, estB, at("2026-12-11T13:00:00Z"), db, fake)).rejects.toThrow(/non relié/);
    await db.delete(schema.reviews).where(eq(schema.reviews.id, rv!.id));
  });

  it("deux organisations, chacune son compte Google (une seule application) : jetons, avis et publications isolés", async () => {
    await linkGoogle(B.ctx, "code-b", at("2026-12-11T13:30:00Z"));
    expect((await getGoogleStatus(B.ctx)).account).toBe("ailleurs@gmail.com");
    expect((await getGoogleStatus(A.ctx)).account).toBe("bistrot@gmail.com");
    // B ne voit que les fiches de son propre compte Google.
    expect((await listGoogleLocations(B.ctx, at("2026-12-11T13:31:00Z"), db, fake)).map((l) => l.locationName)).toEqual(
      [LOC20],
    );
    await expect(setEstablishmentLocation(B.ctx, estB, LOC10, at("2026-12-11T13:31:00Z"), db, fake)).rejects.toThrow(
      /introuvable/,
    );
    await setEstablishmentLocation(B.ctx, estB, LOC20, at("2026-12-11T13:31:00Z"), db, fake);
    await saveAutopublish(
      B.ctx,
      estB,
      { levels: LEVELS({ 5: 0 }), confirmation: "PUBLIER AUTOMATIQUEMENT" },
      at("2026-12-11T13:32:00Z"),
    );
    const b5 = gReview(LOC20, 5, at("2026-12-11T13:40:00Z"));
    const a5 = gReview(LOC10, 5, at("2026-12-11T13:40:00Z"));
    calls.length = 0;
    authUsed.length = 0;
    const r = await runGoogleReviews(at("2026-12-11T14:00:00Z"), db, fake);
    expect(r.orgs).toBe(2);
    expect(r.published).toBeGreaterThanOrEqual(2);
    expect(await reviewByExt(b5.reviewId)).toMatchObject({
      organizationId: B.ctx.organizationId,
      establishmentId: estB,
      replyOrigin: "auto",
    });
    expect(await reviewByExt(a5.reviewId)).toMatchObject({
      organizationId: A.ctx.organizationId,
      establishmentId: est1,
      replyOrigin: "auto",
    });
    // Chaque compte n'a servi que pour ses propres fiches.
    expect(authUsed.filter((x) => x.startsWith("2 ")).every((x) => !x.includes("accounts/1"))).toBe(true);
    expect(authUsed.filter((x) => x.startsWith("1 ")).every((x) => !x.includes("accounts/2"))).toBe(true);
    expect(authUsed.some((x) => x.startsWith("2 ") && x.includes(`${b5.name}/reply`))).toBe(true);
    expect(
      JSON.stringify(
        await db
          .select()
          .from(schema.integrationConnections)
          .where(eq(schema.integrationConnections.organizationId, B.ctx.organizationId)),
      ),
    ).not.toContain(REFRESH_B);
  });

  it("changement de fiche Google : la publication automatique confirmée pour l'ancienne fiche est effacée", async () => {
    await saveAutopublish(
      A.ctx,
      est2,
      { levels: LEVELS({ 5: 1 }), confirmation: "PUBLIER AUTOMATIQUEMENT" },
      at("2026-11-30T08:30:00Z"),
    );
    const rows = () =>
      db.select().from(schema.reviewAutopublish).where(eq(schema.reviewAutopublish.establishmentId, est2));
    expect(await rows()).toHaveLength(1);
    const notes = () =>
      db
        .select()
        .from(schema.reviewPlatformRatings)
        .where(
          and(
            eq(schema.reviewPlatformRatings.establishmentId, est2),
            eq(schema.reviewPlatformRatings.origin, "google"),
          ),
        );
    await db.insert(schema.reviewPlatformRatings).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est2,
      platform: "google",
      recordedOn: "2026-11-01",
      rating: "4.2",
      reviewCount: 80,
      origin: "google",
    });
    await setEstablishmentLocation(A.ctx, est2, null, T0, db, fake);
    expect(await rows()).toHaveLength(0);
    // Les notes de l'ancienne fiche ne font plus la tendance de la nouvelle (C13-188).
    expect(await notes()).toHaveLength(0);
    // Relier de nouveau ne réactive rien : il faut retaper la confirmation.
    await setEstablishmentLocation(A.ctx, est2, LOC11, T0, db, fake);
    expect(await rows()).toHaveLength(0);
    expect((await getAutopublish(A.ctx, est2)).levels["5"]).toMatchObject({ enabled: false });
  });

  it("audit : connexion, synchronisation, réglages et chaque essai de publication", async () => {
    const acts = (
      await db
        .select({ a: schema.auditLog.action })
        .from(schema.auditLog)
        .where(eq(schema.auditLog.organizationId, A.ctx.organizationId))
    ).map((x) => x.a);
    for (const a of [
      "connect.google_account",
      "google.location_set",
      "google.sync",
      "review.autopublish_settings",
      "review.autopublish_schedule",
      "review.autopublish",
      "review.autopublish_edit",
      "review.autopublish_cancel",
      "review.autopublish_now",
    ])
      expect(acts).toContain(a);
    const pubs = await db
      .select()
      .from(schema.reviewPublications)
      .where(eq(schema.reviewPublications.organizationId, A.ctx.organizationId));
    // Chaque essai (attempts) a son audit, plus les blocages et abandons décidés avant l'appel.
    const tries = pubs.reduce((s, p) => s + p.attempts, 0);
    expect(acts.filter((a) => a === "review.autopublish").length).toBeGreaterThanOrEqual(tries);
  });
});

describe("accès retiré et déconnexion", () => {
  it("accès retiré chez Google (invalid_grant au renouvellement) : connexion en erreur, propriétaires prévenus une seule fois", async () => {
    revoked = true;
    expect((await syncGoogleReviews(A.ctx, est2, at("2026-12-12T09:00:00Z"), db, fake)).error).toMatch(/retiré/);
    await syncGoogleReviews(A.ctx, est2, at("2026-12-12T09:30:00Z"), db, fake).catch(() => null);
    const st = await getGoogleStatus(A.ctx);
    expect(st).toMatchObject({ connected: false, status: "error", lastError: expect.stringMatching(/retiré/) });
    expect(
      await db
        .select()
        .from(schema.notifications)
        .where(and(eq(schema.notifications.userId, A.userId), eq(schema.notifications.title, "Google : accès retiré"))),
    ).toHaveLength(1);
    // Le planificateur ne parcourt plus cette organisation (B continue).
    calls.length = 0;
    expect(await runGoogleReviews(at("2026-12-12T10:00:00Z"), db, fake)).toMatchObject({ orgs: 1 });
    revoked = false;
  });

  it("déconnexion du compte Google (google-account) : publications annulées, publication automatique effacée, avis synchronisés retirés, dans la même transaction", async () => {
    const kept = (
      await addReview(
        A.ctx,
        {
          establishmentId: est1,
          source: "tripadvisor",
          reviewedOn: "2026-11-28",
          rating: 5,
          author: "Lou",
          text: "Top",
        },
        "2026-11-30",
      )
    ).id;
    await saveAutopublish(A.ctx, est1, { levels: LEVELS({ 5: 1 }), confirmation: "" }, at("2026-12-12T11:00:00Z"));
    // Publication encore prévue pour l'avis saisi à la main puis rattaché à Google (il restera, détaché) : doit être annulée.
    await db.insert(schema.reviewPublications).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est1,
      reviewId: manualId,
      rating: 4,
      text: "Merci Paul",
      status: "scheduled",
      scheduledFor: at("2026-12-13T09:00:00Z"),
      nextAttemptAt: at("2026-12-13T09:00:00Z"),
    });
    expect(
      (
        await db
          .select()
          .from(schema.reviewAutopublish)
          .where(eq(schema.reviewAutopublish.organizationId, A.ctx.organizationId))
      ).length,
    ).toBeGreaterThan(0);
    await expect(disconnectGoogleAccount({ ...A.ctx, role: "director" }, db, http)).rejects.toThrow(
      PermissionDeniedError,
    );
    // Un administrateur limité à certains établissements ne déconnecte pas l'organisation entière.
    await expect(
      disconnectGoogleAccount({ ...A.ctx, role: "admin", establishmentIds: [est1] }, db, http),
    ).rejects.toThrow(/tous les établissements/);
    expect(await gAccount(A.ctx.organizationId)).toBeTruthy();
    // Notes du jour : celles lues chez Google partent avec l'accès, celle tapée à la main reste (C13-188).
    const note = { rating: "4.6", reviewCount: 120, recordedOn: "2026-12-01" };
    await db.insert(schema.reviewPlatformRatings).values([
      { ...note, organizationId: A.ctx.organizationId, establishmentId: est1, platform: "google", origin: "google" },
      {
        ...note,
        organizationId: A.ctx.organizationId,
        establishmentId: est1,
        platform: "tripadvisor",
        origin: "saisie",
      },
    ]);
    calls.length = 0;
    const r = (await disconnectGoogleAccount(A.ctx, db, http))!;
    expect(calls).toEqual(["POST oauth2.googleapis.com/revoke"]);
    expect(r.reviewsDeleted).toBeGreaterThan(5);
    expect(r.reviewsUnlinked).toBe(1);
    expect(r.publicationsCancelled).toBeGreaterThanOrEqual(1);
    expect(r.autopublishDeleted).toBeGreaterThanOrEqual(1);
    expect(await gAccount(A.ctx.organizationId)).toBeUndefined();
    const listings = await db
      .select()
      .from(schema.integrationConnections)
      .where(
        and(
          eq(schema.integrationConnections.organizationId, A.ctx.organizationId),
          eq(schema.integrationConnections.provider, "google_business"),
        ),
      );
    expect(listings.every((c) => c.secretEnc === null && c.status === "disabled")).toBe(true);
    expect(
      await db
        .select()
        .from(schema.reviews)
        .where(and(eq(schema.reviews.organizationId, A.ctx.organizationId), isNotNull(schema.reviews.externalId))),
    ).toHaveLength(0);
    expect(await db.select().from(schema.reviews).where(eq(schema.reviews.id, kept))).toHaveLength(1);
    // L'avis saisi à la main puis rattaché à Google reste, détaché ; sa publication prévue est annulée.
    expect((await db.select().from(schema.reviews).where(eq(schema.reviews.id, manualId)))[0]).toMatchObject({
      externalId: null,
      externalName: null,
      author: "Paul Martin",
      rating: 4,
    });
    const pubs = await db
      .select()
      .from(schema.reviewPublications)
      .where(eq(schema.reviewPublications.organizationId, A.ctx.organizationId));
    expect(pubs).toHaveLength(1);
    expect(pubs[0]).toMatchObject({
      reviewId: manualId,
      status: "cancelled",
      lastError: "Compte Google déconnecté.",
      nextAttemptAt: null,
    });
    expect(
      await db
        .select()
        .from(schema.reviewAutopublish)
        .where(eq(schema.reviewAutopublish.organizationId, A.ctx.organizationId)),
    ).toHaveLength(0);
    expect((await getGoogleStatus(A.ctx)).connected).toBe(false);
    const audit = (
      await db
        .select()
        .from(schema.auditLog)
        .where(
          and(
            eq(schema.auditLog.organizationId, A.ctx.organizationId),
            eq(schema.auditLog.action, "connect.google_account_disconnect"),
          ),
        )
    )[0]!;
    expect(audit.after).toMatchObject({ reviewsUnlinked: 1 });
    const notes = await db
      .select({ platform: schema.reviewPlatformRatings.platform, origin: schema.reviewPlatformRatings.origin })
      .from(schema.reviewPlatformRatings)
      .where(eq(schema.reviewPlatformRatings.organizationId, A.ctx.organizationId));
    expect(notes).toEqual([{ platform: "tripadvisor", origin: "saisie" }]);
    // L'autre organisation n'est pas touchée.
    expect(await gAccount(B.ctx.organizationId)).toBeTruthy();
    expect(
      await db
        .select()
        .from(schema.reviewAutopublish)
        .where(eq(schema.reviewAutopublish.organizationId, B.ctx.organizationId)),
    ).toHaveLength(1);
    // Relier de nouveau ne réactive rien : la publication automatique doit être reconfirmée.
    await linkGoogle(A.ctx, "code-ok", at("2026-12-12T12:00:00Z"));
    expect((await getAutopublish(A.ctx, est1)).levels["5"]).toMatchObject({ enabled: false });
  });

  it("déconnexion depuis le centre des connexions : même effet (publications annulées, réglages effacés)", async () => {
    const bRev = await db
      .select({ id: schema.reviews.id })
      .from(schema.reviews)
      .where(and(eq(schema.reviews.organizationId, B.ctx.organizationId), isNotNull(schema.reviews.externalId)));
    expect(bRev.length).toBeGreaterThan(0);
    // C12-146 : la page de la connexion disait « Aucune donnée de ce service n'est conservée ».
    const held = async () => (await connectorDetail(B.ctx, GOOGLE_ACCOUNT_PROVIDER))!.held;
    expect(await held()).toMatchObject([{ label: "Avis Google", count: bRev.length }]);
    const r = await disconnectConnector(B.ctx, GOOGLE_ACCOUNT_PROVIDER, null, db);
    expect(await held()).toEqual([]);
    expect(r.recordsDeleted).toBe(bRev.length);
    expect(await gAccount(B.ctx.organizationId)).toBeUndefined();
    expect(
      await db
        .select()
        .from(schema.reviewAutopublish)
        .where(eq(schema.reviewAutopublish.organizationId, B.ctx.organizationId)),
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(schema.reviewPublications)
        .where(
          and(
            eq(schema.reviewPublications.organizationId, B.ctx.organizationId),
            inArray(schema.reviewPublications.status, ["scheduled", "failed", "blocked", "publishing"]),
          ),
        ),
    ).toHaveLength(0);
    // A est relié de nouveau mais ses fiches ont été déliées par la déconnexion : aucune organisation à parcourir.
    expect(await runGoogleReviews(at("2026-12-13T09:00:00Z"), db, fake)).toMatchObject({ orgs: 0 });
  });

  it("compte Google relié avant la v0.132 (sans connectedBy) : jamais mis en erreur sans fiche ; personne retrouvée dans le journal", async () => {
    const C = schema.integrationConnections;
    const [row] = await db
      .insert(C)
      .values({
        organizationId: B.ctx.organizationId,
        establishmentId: null,
        provider: GOOGLE_ACCOUNT_PROVIDER,
        status: "connected",
        secretEnc: sealGoogleTokens({
          accessToken: ACCESS_B,
          refreshToken: REFRESH_B,
          expiresAt: at("2027-01-01T00:00:00Z").toISOString(),
        }),
        publicConfig: {
          account: "ailleurs@gmail.com",
          scopes: ["openid", "email", SCOPE],
          businessProfile: true,
          connectedAt: "2026-11-20T10:00:00.000Z",
          offline: true,
        },
      })
      .returning();
    const stops = async () =>
      (
        await db
          .select()
          .from(schema.auditLog)
          .where(
            and(
              eq(schema.auditLog.organizationId, B.ctx.organizationId),
              eq(schema.auditLog.action, "google.sync_stopped"),
            ),
          )
      ).length;
    // Aucune fiche Google choisie pour la Réputation : la connexion n'est pas touchée.
    await runGoogleReviews(at("2026-12-13T10:00:00Z"), db, fake);
    expect(await gAccount(B.ctx.organizationId)).toMatchObject({ status: "connected", lastError: null });
    expect(await stops()).toBe(0);
    // Fiche choisie, personne introuvable (ni connectedBy ni journal) : arrêt visible, avec le bon motif.
    await db.delete(C).where(and(eq(C.organizationId, B.ctx.organizationId), eq(C.provider, "google_business")));
    await db.insert(C).values({
      organizationId: B.ctx.organizationId,
      establishmentId: estB,
      provider: "google_business",
      status: "connected",
      publicConfig: { accountName: "accounts/2", locationName: LOC20, title: "Ailleurs" },
    });
    await runGoogleReviews(at("2026-12-13T10:30:00Z"), db, fake);
    expect(await gAccount(B.ctx.organizationId)).toMatchObject({
      status: "error",
      lastError: expect.stringMatching(/ne sait plus qui a relié/),
    });
    // Personne retrouvée dans le journal de la connexion : synchronisation avec ses droits relus.
    await db.update(C).set({ status: "connected", lastError: null }).where(eq(C.id, row!.id));
    await db.insert(schema.auditLog).values({
      organizationId: B.ctx.organizationId,
      userId: B.userId,
      action: "connect.google_account",
      entityType: "integration",
      entityId: row!.id,
      after: { account: "ailleurs@gmail.com" },
    });
    const r = await runGoogleReviews(at("2026-12-13T11:00:00Z"), db, fake);
    expect(r.synced).toBeGreaterThanOrEqual(1);
    expect(await gAccount(B.ctx.organizationId)).toMatchObject({ status: "connected", lastError: null });
    expect(await stops()).toBe(1);
  });

  it("relier un autre compte Google sans déconnecter : réservé à l'accès à tous les établissements, réglages et avis de l'ancien compte effacés", async () => {
    await setEstablishmentLocation(A.ctx, est1, LOC10, at("2026-12-13T12:00:00Z"), db, fake);
    await saveAutopublish(
      A.ctx,
      est1,
      { levels: LEVELS({ 5: 1 }), confirmation: "PUBLIER AUTOMATIQUEMENT" },
      at("2026-12-13T12:01:00Z"),
    );
    const settings = () =>
      db
        .select()
        .from(schema.reviewAutopublish)
        .where(eq(schema.reviewAutopublish.organizationId, A.ctx.organizationId));
    expect(await settings()).toHaveLength(1);
    // Administrateur limité à un établissement : refusé avant tout échange avec Google, rien ne change.
    calls.length = 0;
    await expect(
      linkGoogle({ ...A.ctx, role: "admin", establishmentIds: [est1] }, "code-b", at("2026-12-13T12:02:00Z")),
    ).rejects.toThrow(/tous les établissements/);
    expect(calls).toEqual([]);
    expect(await gAccount(A.ctx.organizationId)).toMatchObject({
      publicConfig: expect.objectContaining({ account: "bistrot@gmail.com", connectedBy: A.userId }),
    });
    // Même compte Google relié de nouveau (jetons renouvelés) : la confirmation reste valable.
    await linkGoogle(A.ctx, "code-ok", at("2026-12-13T12:03:00Z"));
    expect(await settings()).toHaveLength(1);
    // Autre compte Google : publication automatique effacée, fiche déliée, avis lus retirés, dans la même transaction.
    await linkGoogle(A.ctx, "code-b", at("2026-12-13T12:04:00Z"));
    expect(await settings()).toHaveLength(0);
    expect((await getAutopublish(A.ctx, est1)).levels["5"]).toMatchObject({ enabled: false });
    expect((await getGoogleStatus(A.ctx)).account).toBe("ailleurs@gmail.com");
    expect((await getGoogleStatus(A.ctx)).establishments.every((e) => e.location === null)).toBe(true);
    const audits = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.action, "connect.google_account"),
        ),
      );
    expect(
      audits.some(
        (a) =>
          (a.before as { account?: string } | null)?.account === "bistrot@gmail.com" &&
          (a.after as { released?: { autopublishDeleted: number } }).released?.autopublishDeleted === 1,
      ),
    ).toBe(true);
  });
});
