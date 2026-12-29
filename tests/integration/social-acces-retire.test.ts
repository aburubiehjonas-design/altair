/** Accès Meta retiré par Facebook (appli MARKETING, tour 72) : dit une fois, publications gardées, reprise toute seule. */
import { randomBytes } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { seal } from "@/lib/auth/secret-box";
import { db, pool, schema } from "@/lib/db/pool";
import type { MetaFetcher } from "@/lib/social/meta";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { checkMetaAccess, META_REVOKED } from "@/lib/services/marketing/social-acces";
import { beginMetaConnect, getMetaStatus } from "@/lib/services/marketing/social-connexion";
import { getSocialAuto } from "@/lib/services/marketing/social-auto";
import { runSocialPublisher } from "@/lib/services/marketing/social-envoi";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives ; aucune requête vers Meta.
const P = schema.socialPosts,
  IC = schema.integrationConnections,
  N = schema.notifications;
const hour = 3_600_000;
const NOW = new Date();
const at = (h: number) => new Date(NOW.getTime() + h * hour);
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
let calls: string[] = [];
let n = 0;
/** Facebook refuse : `reads` dit si la simple lecture de la page est refusée aussi. */
const meta =
  (o: { reads: "ok" | "revoked" | "down"; ig?: { id: string; username: string } | null }): MetaFetcher =>
  async (url, init) => {
    calls.push(init.method);
    const ig = o.ig ?? { id: "987654", username: "test" };
    const refused = { error: { message: "Session has expired", code: 190, error_subcode: 460 } };
    const [status, body] =
      init.method === "GET" && o.reads === "ok"
        ? [
            200,
            {
              name: "Page Test",
              status_code: "FINISHED",
              ...(o.ig === null ? {} : { instagram_business_account: ig }),
            },
          ]
        : init.method === "GET" && o.reads === "down"
          ? [500, { error: { message: "Service unavailable", code: 2 } }]
          : [400, refused];
    return { status: status as number, text: async () => JSON.stringify(body) };
  };
const connection = async () => (await db.select().from(IC).where(eq(IC.establishmentId, est)))[0]!;
const alerts = () => db.select().from(N).where(eq(N.kind, "social_echec"));
async function post() {
  n += 1;
  const [r] = await db
    .insert(P)
    .values({
      organizationId: A.org.id,
      establishmentId: est,
      source: "manuel",
      kind: "post",
      image: Buffer.from("image fictive"),
      imageMime: "image/png",
      networks: ["facebook"],
      caption: `Notre tartare ${n}`,
      scheduledAt: at(-1),
      status: "planifie",
      approvedBy: A.ctx.userId,
      approvedAt: NOW,
      publicToken: `jeton-acces-${n}`.padEnd(32, "x"),
    })
    .returning({ id: P.id });
  return r!.id;
}
const read = async (id: string) => (await db.select().from(P).where(eq(P.id, id)))[0]!;

const previousKey = process.env.SECRETS_ENCRYPTION_KEY;
beforeAll(async () => {
  process.env.SECRETS_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  await resetTestDatabase();
  A = await makeTenant("Acces", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Acces SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Soleil Test", city: "Paris" })).id;
});
beforeEach(async () => {
  calls = [];
  await db.delete(P);
  await db.delete(N);
  await db.delete(IC);
  await db.insert(IC).values({
    organizationId: A.org.id,
    establishmentId: est,
    provider: "meta",
    status: "connected",
    secretEnc: seal("EAAfictif"),
    publicConfig: { pageId: "123456", pageName: "Page Test", igUserId: "987654", igUsername: "test", tokenHint: "x" },
  });
});
afterAll(async () => {
  if (previousKey === undefined) delete process.env.SECRETS_ENCRYPTION_KEY;
  else process.env.SECRETS_ENCRYPTION_KEY = previousKey;
  await pool.end();
});

describe("Fin de l'accès Instagram (90 jours, tour 83)", () => {
  const end = NOW.getTime() + 60 * 24 * hour;
  /** Lecture de la page, plus « debug_token » avec cette date de fin. */
  const withEnd =
    (
      until: number | "refused",
      ig: { id: string; username: string } | null = { id: "987654", username: "test" },
    ): MetaFetcher =>
    async (url, init) => {
      if (new URL(url).pathname.endsWith("/debug_token")) {
        expect(init.headers).toMatchObject({ Authorization: "Bearer 1234567|secret-fictif" });
        return until === "refused"
          ? { status: 400, text: async () => JSON.stringify({ error: { message: "autre application", code: 100 } }) }
          : {
              status: 200,
              text: async () =>
                JSON.stringify({
                  data: { is_valid: true, expires_at: 0, data_access_expires_at: until && Math.floor(until / 1000) },
                }),
            };
      }
      return meta({ reads: "ok", ig })(url, init);
    };
  const day = (n: number) => at(24 * n);
  const config = async () => (await connection()).publicConfig as Record<string, unknown>;
  beforeEach(() => {
    vi.stubEnv("META_APP_ID", "1234567");
    vi.stubEnv("META_APP_SECRET", "secret-fictif");
    vi.stubEnv("APP_URL", "https://altair.test");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("prévenu une fois deux semaines avant, puis une fois à la fin, réglé après une nouvelle liaison", async () => {
    await checkMetaAccess(NOW, db, withEnd(end));
    expect(await alerts()).toHaveLength(0);
    expect((await getMetaStatus(A.ctx, est, db, NOW)).renewal).toBeNull();
    const auth = async (now: Date) =>
      new URL((await beginMetaConnect(A.ctx, est, null, db, now)).url).searchParams.get("auth_type");
    expect(await auth(NOW)).toBe("rerequest");

    await checkMetaAccess(day(47), db, withEnd(end));
    await checkMetaAccess(day(49), db, withEnd(end));
    expect(await alerts()).toMatchObject([{ href: `/administration/connexions?acces=bientot&e=${est}` }]);
    expect((await alerts())[0]!.title).toMatch(/^Accès à Instagram à renouveler avant le /);
    expect((await getMetaStatus(A.ctx, est, db, day(49))).renewal).toMatchObject({ expired: false, what: "Instagram" });
    // « rerequest » ne ferait pas repartir les 90 jours.
    expect(await auth(day(49))).toBe("reauthorize");
    await settleSolvedAlerts(db);
    expect((await alerts())[0]!.readAt).toBeNull();

    // Terminé : Meta ne rend plus le compte Instagram, il reste enregistré et n'est pas dit détaché.
    await checkMetaAccess(day(61), db, withEnd(end, null));
    await checkMetaAccess(day(63), db, withEnd(end, null));
    const titles = (await alerts()).map((n) => n.title);
    expect(titles).toHaveLength(2);
    expect(titles.filter((t) => t.startsWith("Accès à Instagram terminé depuis le "))).toHaveLength(1);
    expect(await config()).toMatchObject({ igUserId: "987654", renewalTold: "termine" });

    await checkMetaAccess(day(65), db, withEnd(end + 90 * 24 * hour));
    expect(await config()).toMatchObject({ renewalTold: null });
    await settleSolvedAlerts(db);
    expect((await alerts()).every((n) => n.readAt)).toBe(true);
  });

  it("accès devenu illisible sur le serveur : la lecture du jour le dit, l'accueil le voit sans rien écrire", async () => {
    await db.update(IC).set({ secretEnc: "illisible" }).where(eq(IC.establishmentId, est));
    expect((await getSocialAuto(A.ctx, est, NOW)).linked).toBe(false);
    expect((await connection()).status).toBe("connected");
    await checkMetaAccess(NOW, db, meta({ reads: "ok" }));
    expect(calls).toEqual([]);
    expect(await connection()).toMatchObject({
      status: "error",
      lastError: "Accès Meta illisible sur le serveur : reliez de nouveau Facebook et Instagram.",
    });
  });

  it("Instagram pas encore rattaché : lire les réglages automatiques n'interroge pas Meta", async () => {
    await db
      .update(IC)
      .set({ publicConfig: { pageId: "123456", igUserId: null }, lastSyncAt: null })
      .where(eq(IC.establishmentId, est));
    expect((await getSocialAuto(A.ctx, est, NOW)).linked).toBe(true);
    expect((await connection()).lastSyncAt).toBeNull();
  });

  it("date absente ou illisible (jeton d'une autre application) : rien n'est annoncé", async () => {
    await checkMetaAccess(NOW, db, withEnd(0));
    await checkMetaAccess(day(2), db, withEnd("refused"));
    expect(await alerts()).toHaveLength(0);
    expect((await connection()).status).toBe("connected");
  });
});

describe("Accès Meta retiré par Facebook", () => {
  it("relu une fois par jour ; retiré : connexion en erreur et une seule notification, puis reprise toute seule", async () => {
    expect(await checkMetaAccess(NOW, db, meta({ reads: "ok" }))).toEqual({ revoked: 0, restored: 0, changed: 0 });
    expect(calls).toHaveLength(1);
    await checkMetaAccess(at(2), db, meta({ reads: "revoked" }));
    expect(calls).toHaveLength(1);
    expect(await checkMetaAccess(at(25), db, meta({ reads: "revoked" }))).toEqual({
      revoked: 1,
      restored: 0,
      changed: 0,
    });
    expect(await connection()).toMatchObject({ status: "error", lastError: META_REVOKED });
    expect(await alerts()).toMatchObject([
      { title: "Instagram / Facebook : accès retiré", href: `/administration/connexions?e=${est}` },
    ]);
    // Toujours retiré : relu, jamais annoncé une deuxième fois.
    await checkMetaAccess(at(32), db, meta({ reads: "revoked" }));
    expect(await alerts()).toHaveLength(1);
    await settleSolvedAlerts(db);
    expect((await alerts())[0]!.readAt).toBeNull();
    // Contrôle de sécurité levé chez Facebook : le même accès remarche, la notification est réglée.
    expect(await checkMetaAccess(at(39), db, meta({ reads: "ok" }))).toEqual({ revoked: 0, restored: 1, changed: 0 });
    expect(await connection()).toMatchObject({ status: "connected", lastError: null });
    await settleSolvedAlerts(db);
    expect((await alerts())[0]!.readAt).not.toBeNull();
  });

  it("panne de Meta : la connexion reste reliée, sans appel à chaque passe", async () => {
    await checkMetaAccess(NOW, db, meta({ reads: "down" }));
    const once = calls.length;
    await checkMetaAccess(at(1), db, meta({ reads: "down" }));
    expect(calls).toHaveLength(once);
    expect((await connection()).status).toBe("connected");
    expect(await alerts()).toHaveLength(0);
  });

  it("envoi refusé pour l'accès : les publications attendent, une seule notification pour toutes", async () => {
    const ids = [await post(), await post(), await post()];
    const r = await runSocialPublisher(NOW, "https://altair.example", db, meta({ reads: "revoked" }));
    expect(r).toMatchObject({ published: 0, failed: 0 });
    for (const id of ids) expect(await read(id)).toMatchObject({ status: "planifie", attempts: 0 });
    expect((await connection()).status).toBe("error");
    expect(await alerts()).toHaveLength(1);
  });

  it("un seul refus alors que la page se lit encore : la connexion n'est pas coupée", async () => {
    const id = await post();
    await runSocialPublisher(NOW, "https://altair.example", db, meta({ reads: "ok" }));
    expect((await connection()).status).toBe("connected");
    expect((await read(id)).status).toBe("echec");
  });

  it("compte Instagram renommé : suivi sans bruit ; remplacé : suivi et annoncé une fois", async () => {
    const config = async () => (await connection()).publicConfig;
    expect(
      (await checkMetaAccess(NOW, db, meta({ reads: "ok", ig: { id: "987654", username: "neuf" } }))).changed,
    ).toBe(1);
    expect(await config()).toMatchObject({ pageId: "123456", igUserId: "987654", igUsername: "neuf", tokenHint: "x" });
    expect(await alerts()).toHaveLength(0);
    const other = meta({ reads: "ok", ig: { id: "555555", username: "autre" } });
    expect((await checkMetaAccess(at(25), db, other)).changed).toBe(1);
    expect((await checkMetaAccess(at(50), db, other)).changed).toBe(0);
    expect(await config()).toMatchObject({ igUserId: "555555", igUsername: "autre" });
    expect(await alerts()).toMatchObject([{ title: "Instagram : le compte a changé" }]);
    await settleSolvedAlerts(db);
    expect((await alerts())[0]!.readAt).toBeNull();
  });

  it("Instagram détaché de la page : relu avant de le croire, annoncé, puis réglé quand il revient", async () => {
    await checkMetaAccess(NOW, db, meta({ reads: "ok", ig: null }));
    expect(calls).toHaveLength(2);
    expect(await connection()).toMatchObject({
      status: "connected",
      publicConfig: { igUserId: null, igUsername: null },
    });
    expect(await alerts()).toMatchObject([{ title: "Instagram n'est plus rattaché à la page Facebook" }]);
    await settleSolvedAlerts(db);
    expect((await alerts())[0]!.readAt).toBeNull();
    await checkMetaAccess(at(25), db, meta({ reads: "ok" }));
    expect((await connection()).publicConfig).toMatchObject({ igUserId: "987654" });
    expect(await alerts()).toHaveLength(1);
    await settleSolvedAlerts(db);
    expect((await alerts())[0]!.readAt).not.toBeNull();
  });
});
