import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import {
  assertCanReplace,
  compteARelier,
  beginGoogleConnect,
  disconnectGoogleAccount,
  finishGoogleConnect,
  GOOGLE_ACCOUNT_PROVIDER,
  googleAccountAccessToken,
  GoogleAccountError,
  readGoogleTokens,
  type HttpFetcher,
} from "@/lib/services/account/google-account";
import { call, type GoogleFetcher } from "@/lib/google/business";
import { readFiche } from "@/lib/google/fiche-edit";
import { runAccountClosures } from "@/lib/services/account/account-closure";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { deleteClientNow } from "@/lib/services/platform/platform-admin";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Accès au compte Google (tour 12) : retrait, remplacement, renouvellement. Google est toujours simulé. */
const IC = schema.integrationConnections;
const ENV = {
  ...process.env,
  GOOGLE_OAUTH_CLIENT_ID: "cid.apps.googleusercontent.com",
  GOOGLE_OAUTH_CLIENT_SECRET: "csecret",
  APP_URL: "https://altair.test",
} as NodeJS.ProcessEnv;
const now = new Date("2026-12-24T09:00:00Z");
const SCOPE = "openid email https://www.googleapis.com/auth/business.manage";

let revoked: string[] = [];
let refreshes = 0;
let google = { email: "resto@exemple.fr", refresh: "rt-1" as string | null, access: "at-1", scope: SCOPE };
let onRevoke: (() => Promise<void>) | null = null;
const fetcher: HttpFetcher = async (url, init) => {
  const body = new URLSearchParams(init?.body ?? "");
  const ok = (o: unknown) => ({ ok: true, status: 200, json: async () => o });
  if (url.includes("/revoke")) {
    revoked.push(body.get("token")!);
    await onRevoke?.();
    return ok({});
  }
  if (url.includes("/token")) {
    if (body.get("grant_type") === "refresh_token") {
      refreshes++;
      return ok({ access_token: `at-renouvele-${refreshes}`, expires_in: 3600 });
    }
    return ok({
      access_token: google.access,
      ...(google.refresh ? { refresh_token: google.refresh } : {}),
      expires_in: 3600,
      scope: google.scope,
    });
  }
  return ok({ email: google.email, email_verified: true });
};
type T = Awaited<ReturnType<typeof makeTenant>>;
const link = (t: T, g: Partial<typeof google> = {}) => {
  google = { email: "resto@exemple.fr", refresh: "rt-1", access: "at-1", scope: SCOPE, ...g };
  const { url, cookie } = beginGoogleConnect(t.ctx, now, ENV);
  const state = new URL(url).searchParams.get("state");
  return finishGoogleConnect(t.ctx, { code: "good", state }, cookie, db, fetcher, now, ENV);
};
const row = async (t: T) =>
  (
    await db
      .select()
      .from(IC)
      .where(and(eq(IC.organizationId, t.ctx.organizationId), eq(IC.provider, GOOGLE_ACCOUNT_PROVIDER)))
  )[0];

let A: T, B: T;
beforeEach(async () => {
  await resetTestDatabase();
  A = await makeTenant("Premier");
  B = await makeTenant("Second");
  revoked = [];
  refreshes = 0;
  onRevoke = null;
});
afterAll(async () => {
  await pool.end();
});

describe("retrait de l'accès chez Google", () => {
  it("même compte relié à deux restaurants : délier l'un ne coupe pas l'autre", async () => {
    await link(A);
    await link(B, { email: "Resto@exemple.fr", refresh: "rt-2", access: "at-2" });
    await disconnectGoogleAccount(A.ctx, db, fetcher);
    expect(await row(A)).toBeUndefined();
    expect(revoked).toEqual([]); // Google retirerait l'accès des deux
    expect((await row(B))!.status).toBe("connected");
    await disconnectGoogleAccount(B.ctx, db, fetcher);
    expect(revoked).toEqual(["rt-2"]); // dernier lien : retiré chez Google
  });

  it("remplacé par un autre compte : l'accès de l'ancien est retiré, jamais celui du nouveau", async () => {
    await link(A);
    await link(A, { email: "autre@exemple.fr", refresh: "rt-autre", access: "at-autre" });
    expect(revoked).toEqual(["rt-1"]);
    expect(readGoogleTokens((await row(A))!.secretEnc)!.refreshToken).toBe("rt-autre");
  });

  it("l'accès est effacé d'ALTAIR avant l'appel à Google : une reconnexion pendant ce temps est gardée", async () => {
    await link(A);
    onRevoke = async () => {
      onRevoke = null;
      expect(await row(A)).toBeUndefined();
      await link(A, { email: "autre@exemple.fr", refresh: "rt-autre" });
    };
    await disconnectGoogleAccount(A.ctx, db, fetcher);
    expect((await row(A))!.publicConfig).toMatchObject({ account: "autre@exemple.fr" });
  });
});

describe("société effacée : son accès est retiré chez Google (C13-192)", () => {
  const appels = () =>
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if (!String(url).includes("/revoke")) throw new Error(`Appel inattendu : ${String(url)}`);
      revoked.push(new URLSearchParams(String(init?.body)).get("token")!);
      return new Response("{}");
    });
  const fermer = (t: T) =>
    db
      .update(schema.organizations)
      .set({ closureRequestedAt: new Date("2026-11-01T00:00:00Z") })
      .where(eq(schema.organizations.id, t.org.id));

  it("fermeture au 31e jour : retiré, sauf si un autre restaurant utilise ce compte", async () => {
    const spy = appels();
    try {
      await link(A);
      await link(B, { refresh: "rt-2" });
      await fermer(A);
      expect(await runAccountClosures(now)).toEqual({ closed: 1, failed: 0 });
      expect(await row(A)).toBeUndefined();
      expect(revoked).toEqual([]);
      await fermer(B);
      expect(await runAccountClosures(now)).toEqual({ closed: 1, failed: 0 });
      expect(revoked).toEqual(["rt-2"]);
    } finally {
      spy.mockRestore();
    }
  });

  it("effacement immédiat par l'administration : retiré ; Google en panne n'empêche rien", async () => {
    const spy = appels();
    try {
      await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, B.userId));
      await link(A);
      await deleteClientNow(B.userId, { organizationId: A.org.id, confirmName: "Premier" });
      expect(revoked).toEqual(["rt-1"]);
      const C = await makeTenant("Troisième");
      await link(C, { email: "trois@exemple.fr", refresh: "rt-3" });
      spy.mockRejectedValue(new Error("réseau"));
      await deleteClientNow(B.userId, { organizationId: C.org.id, confirmName: "Troisième" });
      expect(await row(C)).toBeUndefined();
    } finally {
      spy.mockRestore();
    }
  });
});

describe("reconnexion", () => {
  it("même compte sans nouvel accès hors ligne : l'ancien est gardé et rien n'est retiré", async () => {
    await link(A);
    await link(A, { refresh: null, access: "at-2" });
    expect(readGoogleTokens((await row(A))!.secretEnc)).toMatchObject({ accessToken: "at-2", refreshToken: "rt-1" });
    expect((await row(A))!.publicConfig).toMatchObject({ offline: true });
    expect(revoked).toEqual([]);
  });

  it("autre compte sans accès hors ligne : jamais celui de l'ancien compte", async () => {
    await link(A);
    await link(A, { email: "autre@exemple.fr", refresh: null, access: "at-2" });
    expect(readGoogleTokens((await row(A))!.secretEnc)!.refreshToken).toBeNull();
    expect((await row(A))!.publicConfig).toMatchObject({ offline: false });
  });

  it("C07-237 : même compte relié de nouveau, l'ancien refus d'une fiche n'est plus affiché", async () => {
    const co = await createCompany(A.ctx, { legalName: "Premier SAS" });
    const est = await createEstablishment(A.ctx, { companyId: co.id, name: "Salle" });
    await link(A);
    await db.insert(IC).values({
      organizationId: A.org.id,
      establishmentId: est.id,
      provider: "google_business",
      status: "connected",
      lastError: "Accès refusé par Google.",
      publicConfig: { locationName: "locations/1", title: "Salle", accessAlertAt: now.toISOString() },
    });
    await link(A, { refresh: null, access: "at-2" });
    const [fiche] = await db.select().from(IC).where(eq(IC.establishmentId, est.id));
    expect(fiche).toMatchObject({ lastError: null, status: "connected" });
    expect(fiche!.publicConfig).toEqual({ locationName: "locations/1", title: "Salle" });
  });

  it("C07-235 : compte commun, refusé avant de partir chez Google à qui ne voit pas tous les restaurants", async () => {
    const limite = { ...A.ctx, establishmentIds: [] };
    await expect(assertCanReplace(limite, db)).resolves.toBeUndefined(); // rien de relié : première liaison permise
    await link(A);
    await expect(assertCanReplace(limite, db)).rejects.toBeInstanceOf(GoogleAccountError);
    await expect(assertCanReplace(A.ctx, db)).resolves.toBeUndefined();
  });

  it("accès arrêté : le compte d'avant est proposé d'office ; un autre compte dit ce qui part (C04-421)", async () => {
    expect(await compteARelier(A.ctx, db)).toBeNull();
    expect((await link(A)).remplace).toBeNull();
    // Accès qui marche : le choix du compte reste libre.
    expect(await compteARelier(A.ctx, db)).toBeNull();
    expect(new URL(beginGoogleConnect(A.ctx, now, ENV).url).searchParams.has("login_hint")).toBe(false);
    await db.update(IC).set({ status: "error" }).where(eq(IC.organizationId, A.ctx.organizationId));
    const compte = await compteARelier(A.ctx, db);
    expect(compte).toBe("resto@exemple.fr");
    expect(await compteARelier(B.ctx, db)).toBeNull();
    expect(new URL(beginGoogleConnect(A.ctx, now, ENV, compte).url).searchParams.get("login_hint")).toBe(compte);
    expect((await link(A)).remplace).toBeNull();
    const r = await link(A, { email: "autre@exemple.fr", refresh: "rt-autre", access: "at-autre" });
    expect(r.remplace).toEqual({ account: "resto@exemple.fr", avis: 0 });
  });

  it("case des fiches non cochée : le retour le dit", async () => {
    expect((await link(A, { scope: "openid email" })).businessProfile).toBe(false);
    expect((await link(A)).businessProfile).toBe(true);
  });

  it("réponse de Google illisible : message clair, rien n'est enregistré", async () => {
    const { url, cookie } = beginGoogleConnect(A.ctx, now, ENV);
    const state = new URL(url).searchParams.get("state");
    const html: HttpFetcher = async () => ({ ok: true, status: 200, json: async () => JSON.parse("<html>") });
    await expect(
      finishGoogleConnect(A.ctx, { code: "good", state }, cookie, db, html, now, ENV),
    ).rejects.toBeInstanceOf(GoogleAccountError);
    expect(await row(A)).toBeUndefined();
  });
});

describe("jeton refusé par Google avant sa date de fin", () => {
  it("le prochain appel demande un nouveau jeton, une seule fois", async () => {
    await link(A, { access: "at-refuse" });
    const get = () => googleAccountAccessToken(A.ctx.organizationId, db, fetcher, now, ENV);
    expect(await get()).toBe("at-refuse");
    const refus: GoogleFetcher = async () => ({ status: 401, headers: { get: () => null }, text: async () => "{}" });
    await expect(call("at-refuse", "GET", "https://mybusiness.googleapis.com/v4/x", refus)).rejects.toMatchObject({
      status: 401,
      retryable: true,
    });
    expect(await get()).toBe("at-renouvele-1");
    expect(await get()).toBe("at-renouvele-1");
    expect(refreshes).toBe(1);
  });
});

describe("réponse de Google coupée ou illisible", () => {
  const answer =
    (text: () => Promise<string>): GoogleFetcher =>
    async () => ({ status: 200, headers: { get: () => null }, text });

  it("coupure pendant la lecture de la fiche : « Google ne répond pas », pas une erreur technique", async () => {
    const cut = answer(async () => {
      throw new Error("socket hang up");
    });
    await expect(readFiche("t", "accounts/1/locations/2", cut)).rejects.toThrow(/Google ne répond pas/);
  });

  it("acceptée mais illisible : effet inconnu, à revérifier", async () => {
    const html = answer(async () => "<html>");
    await expect(call("t", "POST", "https://mybusiness.googleapis.com/v4/x", html)).rejects.toMatchObject({
      status: null,
      retryable: true,
    });
  });
});
