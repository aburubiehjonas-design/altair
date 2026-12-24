import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, like } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { runPennylaneChanges } from "@/lib/services/finance/pennylane-changes";
import {
  AWAITING_ACCESS,
  TOO_LATE,
  refreshSocialStats,
  retryPost,
  runSocialPublisher,
  saveMetaConnection,
} from "@/lib/services/marketing/social";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Files d'attente automatiques (audit 360°, chantier 12, tour 10) : ce qui attend chez un restaurant ne retient jamais les
 * autres, et rien ne part avec des jours de retard. Données fictives ; Meta simulé, aucun réseau.
 */
const P = schema.socialPosts,
  IC = schema.integrationConnections;
const TOKEN = "EAAB" + "x".repeat(60);
const URL_SITE = "https://altair.test";
const NOW = new Date("2026-12-24T09:00:00Z");
const ago = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let sansMeta: string, relie: string;

beforeEach(async () => {
  await resetTestDatabase();
  A = await makeTenant("Sans Meta", "owner", ["marketing"]);
  B = await makeTenant("Relié", "owner", ["marketing"]);
  const site = async (t: typeof A) => {
    const co = await createCompany(t.ctx, { legalName: "Fictif SAS" });
    return (await createEstablishment(t.ctx, { companyId: co.id, name: "Bistrot", city: "Paris" })).id;
  };
  sansMeta = await site(A);
  relie = await site(B);
  await saveMetaConnection(B.ctx, relie, TOKEN, "123456789");
});
afterAll(async () => {
  await pool.end();
});

const post = (t: typeof A, establishmentId: string, v: Partial<typeof P.$inferInsert> = {}) => ({
  organizationId: t.ctx.organizationId,
  establishmentId,
  source: "manuel",
  mediaIds: [randomUUID()],
  networks: ["facebook"],
  caption: "Publication fictive",
  scheduledAt: ago(1),
  updatedAt: ago(1),
  status: "planifie",
  publicToken: randomUUID(),
  ...v,
});
const add = async (...rows: ReturnType<typeof post>[]) =>
  (await db.insert(P).values(rows).returning({ id: P.id })).map((r) => r.id);
const read = async (id: string) => (await db.select().from(P).where(eq(P.id, id)))[0]!;
const notifs = (t: typeof A) =>
  db
    .select({ title: schema.notifications.title })
    .from(schema.notifications)
    .where(
      and(
        eq(schema.notifications.organizationId, t.ctx.organizationId),
        like(schema.notifications.title, "%non parue%"),
      ),
    );

describe("publications Instagram et Facebook en retard", () => {
  it("Meta relié après coup : rien ne part avec des jours de retard, la personne est prévenue une fois et peut relancer", async () => {
    const vieille = { scheduledAt: ago(24 * 40), updatedAt: ago(24 * 45), lastError: AWAITING_ACCESS };
    const [un, deux, recente] = await add(
      post(B, relie, vieille),
      post(B, relie, { ...vieille, scheduledAt: ago(30) }),
      post(B, relie, { scheduledAt: ago(5), updatedAt: ago(24 * 45) }),
    );
    expect(await runSocialPublisher(NOW, URL_SITE)).toMatchObject({ published: 1, expired: 2 });
    expect(await read(un!)).toMatchObject({ status: "echec", lastError: TOO_LATE, external: {}, publishedAt: null });
    expect(await read(deux!)).toMatchObject({ status: "echec", lastError: TOO_LATE });
    expect(await read(recente!)).toMatchObject({ status: "publie" });
    expect(await notifs(B)).toEqual([{ title: "2 publications non parues à temps" }]);
    expect(await runSocialPublisher(NOW, URL_SITE)).toMatchObject({ published: 0, expired: 0 });
    // « Nouvel essai » : la personne la veut maintenant, l'ancienne date ne la refait pas expirer.
    await retryPost(B.ctx, un!);
    expect(await runSocialPublisher(new Date(), URL_SITE)).toMatchObject({ published: 1, expired: 0 });
    expect(await read(un!)).toMatchObject({ status: "publie" });
  });

  it("validée hier soir pour une date passée : envoyée ; déjà en ligne sur un réseau : « publiée en partie »", async () => {
    const [validee, moitie] = await add(
      post(B, relie, { scheduledAt: ago(72), updatedAt: ago(10) }),
      post(B, relie, {
        scheduledAt: ago(72),
        updatedAt: ago(48),
        networks: ["instagram", "facebook"],
        external: { facebook: { id: "1" } },
      }),
    );
    expect(await runSocialPublisher(NOW, URL_SITE)).toMatchObject({ published: 1, expired: 1 });
    expect(await read(validee!)).toMatchObject({ status: "publie" });
    expect(await read(moitie!)).toMatchObject({ status: "partiel", external: { facebook: { id: "1" } } });
  });
});

describe("ce qui attend chez un restaurant ne retient pas les autres", () => {
  it("60 publications sans accès Meta : celle d'un autre restaurant part quand même", async () => {
    await add(...Array.from({ length: 60 }, () => post(A, sansMeta, { scheduledAt: ago(3) })));
    const [id] = await add(post(B, relie));
    expect(await runSocialPublisher(NOW, URL_SITE)).toMatchObject({ published: 1, waiting: 60 });
    expect(await read(id!)).toMatchObject({ status: "publie" });
  });

  it("panne inattendue chez un restaurant : celle d'un autre part quand même, et l'échec est signalé", async () => {
    await add(post(A, sansMeta, { scheduledAt: ago(3) }));
    const [id] = await add(post(B, relie));
    await pool.query(
      `CREATE FUNCTION panne_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.establishment_id = '${sansMeta}' THEN RAISE EXCEPTION 'panne simulée'; END IF; RETURN NEW; END $$;
       CREATE TRIGGER panne_test BEFORE UPDATE ON social_posts FOR EACH ROW EXECUTE FUNCTION panne_test();`,
    );
    try {
      await expect(runSocialPublisher(NOW, URL_SITE)).rejects.toThrow(/publications : 1 sur 2 en échec/);
    } finally {
      await pool.query("DROP TRIGGER panne_test ON social_posts; DROP FUNCTION panne_test();");
    }
    expect(await read(id!)).toMatchObject({ status: "publie" });
  });

  it("60 publications d'un compte Meta débranché : les statistiques des autres sont relues", async () => {
    const parue = { status: "publie", publishedAt: ago(20), external: { facebook: { id: "9" } } };
    await add(...Array.from({ length: 60 }, () => post(A, sansMeta, parue)));
    const [id] = await add(post(B, relie, parue));
    expect(await refreshSocialStats(NOW)).toBe(1);
    expect((await read(id!)).statsAt).toEqual(NOW);
  });

  it("205 restaurants reliés à Pennylane : tous sont suivis, pas seulement 200", async () => {
    const [e] = await db.select().from(schema.establishments).where(eq(schema.establishments.id, sansMeta));
    const { id: _id, ...base } = e!;
    const sites = await db
      .insert(schema.establishments)
      .values(Array.from({ length: 205 }, (_, i) => ({ ...base, name: `Fictif ${i}` })))
      .returning({ id: schema.establishments.id });
    await db.insert(IC).values(
      sites.map((s) => ({
        organizationId: A.ctx.organizationId,
        establishmentId: s.id,
        provider: "pennylane",
        status: "connected" as const,
        autoSync: true,
        secretEnc: "fictif",
      })),
    );
    expect((await runPennylaneChanges(NOW)).connections).toBe(205);
  });
});
