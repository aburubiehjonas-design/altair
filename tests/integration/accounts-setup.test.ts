import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { prefillEstablishmentFromSiret } from "@/lib/services/account/company-autofill";
import { accountsToConnect } from "@/lib/services/account/accounts-setup";
import {
  beginGoogleConnect,
  finishGoogleConnect,
  GoogleAccountError,
  GOOGLE_ACCOUNT_PROVIDER,
  type HttpFetcher,
} from "@/lib/services/account/google-account";
import { disconnectConnector } from "@/lib/services/account/connect";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { DirectoryError, type DirectoryFetcher } from "@/lib/structure/company-directory";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>,
  B: Awaited<ReturnType<typeof makeTenant>>,
  M: Awaited<ReturnType<typeof makeTenant>>;
let est: string, co: string;
const SIRET = "55203253400646";
const directory: DirectoryFetcher = async () => ({
  ok: true,
  status: 200,
  json: async () => ({
    results: [
      {
        siren: "552032534",
        nom_raison_sociale: "LE SOLEIL SAS",
        matching_etablissements: [
          {
            siret: SIRET,
            numero_voie: "17",
            type_voie: "BOULEVARD",
            libelle_voie: "HAUSSMANN",
            code_postal: "75009",
            libelle_commune: "PARIS",
            activite_principale: "56.10A",
            liste_idcc: ["1979"],
            etat_administratif: "A",
          },
        ],
        dirigeants: [{ nom: "DUPONT", prenoms: "MARIE", qualite: "Gérant", type_dirigeant: "personne physique" }],
      },
    ],
  }),
});
const ENV = {
  ...process.env,
  GOOGLE_OAUTH_CLIENT_ID: "cid.apps.googleusercontent.com",
  GOOGLE_OAUTH_CLIENT_SECRET: "csecret",
  APP_URL: "https://altair.test",
} as NodeJS.ProcessEnv;
const calls: { url: string; body?: string; auth?: string }[] = [];
const google: HttpFetcher = async (url, init) => {
  calls.push({ url, body: init?.body, auth: init?.headers?.Authorization });
  if (url.startsWith("https://oauth2.googleapis.com/token"))
    return {
      ok: new URLSearchParams(init!.body!).get("code") === "good",
      status: 200,
      json: async () => ({
        access_token: "at-1",
        refresh_token: "rt-1",
        expires_in: 3599,
        scope: "openid email https://www.googleapis.com/auth/business.manage",
      }),
    };
  if (url.startsWith("https://openidconnect.googleapis.com/v1/userinfo"))
    return {
      ok: init?.headers?.Authorization === "Bearer at-1",
      status: 200,
      json: async () => ({ email: "soleil@gmail.com", email_verified: true, name: "Soleil" }),
    };
  if (url.startsWith("https://oauth2.googleapis.com/revoke")) return { ok: true, status: 200, json: async () => ({}) };
  return { ok: false, status: 404, json: async () => ({}) };
};
const gconn = async (org: string) =>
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

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Soleil");
  B = await makeTenant("Voisin");
  co = (await createCompany(A.ctx, { legalName: "Soleil" })).id;
  est = (await createEstablishment(A.ctx, { companyId: co, name: "Le Soleil", city: "Paris 9e" })).id;
  M = { ...A, ctx: { ...A.ctx, role: "manager" as const } };
});
afterAll(async () => {
  await pool.end();
});

describe("comptes à relier", () => {
  it("nouveau restaurant : rien n'est déclaré relié ; Google en attente sans application, caisse et banque en attente avec secours", async () => {
    const r = await accountsToConnect(A.ctx, db, { ...process.env, GOOGLE_OAUTH_CLIENT_ID: "" } as NodeJS.ProcessEnv);
    const st = Object.fromEntries(r.items.map((i) => [i.key, i.state]));
    expect(st).toEqual({
      entreprise: "ready",
      pennylane: "ready",
      caisse: "waiting",
      banque: "waiting",
      google: "waiting",
      email: "ready",
      boite_mail: "waiting",
      reseaux: "waiting",
      reservations: "waiting",
    });
    expect(r.linked).toBe(0);
    expect(r.items.find((i) => i.key === "google")!.action).toBeNull();
    expect(r.incompleteEstablishments.map((e) => e.name)).toEqual(["Le Soleil"]);
    const ready = await accountsToConnect(A.ctx, db, ENV);
    expect(ready.items.find((i) => i.key === "google")).toMatchObject({
      state: "ready",
      action: { href: "/connect/oauth/google" },
    });
  });

  it("SIRET seul : fiche remplie depuis l'annuaire sans écraser ce qui est saisi, société et dirigeant complétés, audit", async () => {
    const r = await prefillEstablishmentFromSiret(A.ctx, est, SIRET, db, directory);
    expect(r.filled.sort()).toEqual([
      "addressLine",
      "apeCode",
      "idcc",
      "legalName",
      "postalCode",
      "representativeName",
      "siren",
      "siret",
    ]);
    const [e] = await db.select().from(schema.establishments).where(eq(schema.establishments.id, est));
    expect(e).toMatchObject({
      siret: SIRET,
      addressLine: "17 Boulevard Haussmann",
      postalCode: "75009",
      city: "Paris 9e",
      apeCode: "56.10A",
      idcc: "1979",
      name: "Le Soleil",
    });
    const [c] = await db.select().from(schema.companies).where(eq(schema.companies.id, co));
    expect(c).toMatchObject({ siren: "552032534", legalName: "LE SOLEIL SAS" });
    expect(c!.hrSettings).toMatchObject({ representativeName: "Marie Dupont", representativeTitle: "Gérant" });
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.action, "establishment.prefill_siret"),
        ),
      );
    expect(audit).toHaveLength(1);
    const again = await prefillEstablishmentFromSiret(A.ctx, est, SIRET, db, directory);
    expect(again.filled).toEqual([]);
    expect((await accountsToConnect(A.ctx, db, ENV)).items.find((i) => i.key === "entreprise")!.state).toBe(
      "connected",
    );
  });

  it("SIRET : droits, cloisonnement et SIRET inconnu", async () => {
    await expect(prefillEstablishmentFromSiret(M.ctx, est, SIRET, db, directory)).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    await expect(prefillEstablishmentFromSiret(B.ctx, est, SIRET, db, directory)).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    await expect(prefillEstablishmentFromSiret(A.ctx, est, "73282932000074", db, directory)).rejects.toBeInstanceOf(
      DirectoryError,
    );
  });

  it("Google en un clic : PKCE + état, connexion enregistrée seulement après lecture de l'identité, jetons chiffrés", async () => {
    const now = new Date("2026-11-30T15:00:00Z");
    const { url, cookie } = beginGoogleConnect(A.ctx, now, ENV);
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("redirect_uri")).toBe("https://altair.test/connect/oauth/google/retour");
    expect(u.searchParams.get("scope")).toContain("business.manage");
    expect(cookie).not.toContain(u.searchParams.get("state")!);
    const state = u.searchParams.get("state")!;
    await expect(
      finishGoogleConnect(A.ctx, { code: "good", state: "autre" }, cookie, db, google, now, ENV),
    ).rejects.toBeInstanceOf(GoogleAccountError);
    await expect(
      finishGoogleConnect(B.ctx, { code: "good", state }, cookie, db, google, now, ENV),
    ).rejects.toBeInstanceOf(GoogleAccountError);
    await expect(
      finishGoogleConnect(
        A.ctx,
        { code: "good", state },
        cookie,
        db,
        google,
        new Date(now.getTime() + 11 * 60_000),
        ENV,
      ),
    ).rejects.toThrow(/expirée/);
    await expect(
      finishGoogleConnect(A.ctx, { error: "access_denied", state }, cookie, db, google, now, ENV),
    ).rejects.toThrow(/annulée/);
    await expect(finishGoogleConnect(A.ctx, { code: "bad", state }, cookie, db, google, now, ENV)).rejects.toThrow(
      /pas confirmé la connexion/,
    );
    expect(await gconn(A.ctx.organizationId)).toBeUndefined();
    const r = await finishGoogleConnect(A.ctx, { code: "good", state }, cookie, db, google, now, ENV);
    expect(r.email).toBe("soleil@gmail.com");
    const tokenCall = calls.find((c) => c.url.includes("/token") && c.body?.includes("code=good"))!;
    expect(new URLSearchParams(tokenCall.body).get("code_verifier")).toMatch(/^[\w-]{40,}$/);
    const row = (await gconn(A.ctx.organizationId))!;
    expect(row).toMatchObject({ status: "connected", establishmentId: null });
    expect(row.secretEnc).not.toContain("rt-1");
    expect(row.publicConfig).toMatchObject({ account: "soleil@gmail.com", businessProfile: true, offline: true });
    const g = (await accountsToConnect(A.ctx, db, ENV)).items.find((i) => i.key === "google")!;
    expect(g).toMatchObject({ state: "connected", detail: expect.stringContaining("soleil@gmail.com") });
    expect(beginGoogleConnect.bind(null, M.ctx, now, ENV)).toThrow(PermissionDeniedError);
  });

  it("déconnexion depuis le centre : accès effacé d'ALTAIR", async () => {
    await disconnectConnector(A.ctx, GOOGLE_ACCOUNT_PROVIDER, null, db);
    expect(await gconn(A.ctx.organizationId)).toBeUndefined();
    expect((await accountsToConnect(A.ctx, db, ENV)).items.find((i) => i.key === "google")!.state).toBe("ready");
  });
});
