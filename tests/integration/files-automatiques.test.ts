import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, inArray, like } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { runPennylaneChanges } from "@/lib/services/finance/pennylane-changes";
import {
  AWAITING_ACCESS,
  TOO_LATE,
  postHold,
  refreshSocialStats,
  runSocialPublisher,
} from "@/lib/services/marketing/social-envoi";
import { cancelPost, retryPost, updatePost } from "@/lib/services/marketing/social";
import { renderPendingImages } from "@/lib/services/marketing/social-images";
import { saveSocialSettings } from "@/lib/services/marketing/social-reglages";
import { saveMetaConnection } from "@/lib/services/marketing/social-connexion";
import { generateAutoPosts } from "@/lib/services/marketing/social-auto";
import { expireGoogleDrafts } from "@/lib/services/marketing/google-posts-brouillons";
import type { MetaFetcher } from "@/lib/social/meta";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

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
/** Dernier essai vieilli de deux heures : l'attente entre deux essais (tour 86) est passée. */
const attendre = (id: string) =>
  db
    .update(P)
    .set({ updatedAt: new Date(NOW.getTime() - 2 * 3_600_000) })
    .where(eq(P.id, id));
const notifs = (t: typeof A) =>
  db
    .select({ title: schema.notifications.title })
    .from(schema.notifications)
    .where(
      and(eq(schema.notifications.organizationId, t.ctx.organizationId), like(schema.notifications.title, "%parue%")),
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

  it("trois en retard, dont une seulement pour Facebook : une alerte par page où les corriger (C04-426)", async () => {
    const C = await db.select().from(schema.notifications);
    const avant = new Set(C.map((n) => n.id));
    const tard = { scheduledAt: ago(30), updatedAt: ago(30) };
    const [, , seule] = await add(
      post(B, relie, { ...tard, networks: ["instagram"] }),
      post(B, relie, { ...tard, networks: ["instagram", "facebook"] }),
      post(B, relie, tard),
    );
    expect(await runSocialPublisher(NOW, URL_SITE)).toMatchObject({ expired: 3 });
    const dites = (await db.select().from(schema.notifications)).filter((n) => !avant.has(n.id));
    expect(dites.map((n) => [n.title, n.href]).sort()).toEqual([
      ["2 publications non parues à temps sur Instagram", `/instagram?e=${relie}#en-echec`],
      ["Publication non parue à temps sur Facebook", `/reseaux-sociaux/${seule}`],
    ]);
    await db.delete(schema.notifications).where(
      inArray(
        schema.notifications.id,
        dites.map((n) => n.id),
      ),
    );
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

describe("geste ou panne pendant la passe (C12-046 à C12-048)", () => {
  const meta =
    (pendant: (message: string) => Promise<unknown>, envoyes: string[]): MetaFetcher =>
    async (url, init) => {
      const texte = decodeURIComponent(`${url} ${String(init.body ?? "")}`.replaceAll("+", " "));
      if (init.method === "POST") envoyes.push(texte);
      await pendant(texte);
      return { status: 200, text: async () => JSON.stringify({ id: "4242", post_id: "4242" }) };
    };

  it("annulée ou corrigée pendant l'envoi de la précédente : son état actuel l'emporte", async () => {
    const [un, annulee, corrigee] = await add(
      post(B, relie, { caption: "Première", scheduledAt: ago(3) }),
      post(B, relie, { caption: "Annulée", scheduledAt: ago(2) }),
      post(B, relie, { caption: "Ancien texte", scheduledAt: ago(1) }),
    );
    const envoyes: string[] = [];
    let fait = false;
    const f = meta(async () => {
      if (fait) return;
      fait = true;
      await db.update(P).set({ status: "annule" }).where(eq(P.id, annulee!));
      await db.update(P).set({ caption: "Nouveau texte" }).where(eq(P.id, corrigee!));
    }, envoyes);
    expect(await runSocialPublisher(NOW, URL_SITE, db, f)).toMatchObject({ published: 2 });
    expect(await read(un!)).toMatchObject({ status: "publie" });
    expect(await read(annulee!)).toMatchObject({ status: "annule", external: {} });
    expect(envoyes.join("\n")).not.toContain("Annulée");
    expect(envoyes.join("\n")).toContain("Nouveau texte");
    expect(envoyes.join("\n")).not.toContain("Ancien texte");
  });

  it("annulée entre Facebook et Instagram : le second n'est pas envoyé, le premier reste noté", async () => {
    await db
      .update(IC)
      .set({
        publicConfig: { pageId: "123456789", pageName: "P", igUserId: "777", igUsername: "p", tokenHint: "xxxx" },
      })
      .where(eq(IC.establishmentId, relie));
    const [id] = await add(post(B, relie, { networks: ["facebook", "instagram"] }));
    const envoyes: string[] = [];
    const f = meta(() => db.update(P).set({ status: "annule" }).where(eq(P.id, id!)), envoyes);
    await runSocialPublisher(NOW, URL_SITE, db, f);
    expect(await read(id!)).toMatchObject({ status: "partiel", external: { facebook: { id: "4242" } } });
    expect(envoyes.some((e) => e.includes("/777/"))).toBe(false);
  });

  it("serveur arrêté juste après l'accord de Meta : jamais renvoyée seule, la personne est prévenue (C12-051)", async () => {
    const [id] = await add(post(B, relie));
    const envoyes: string[] = [];
    let noteAvant: unknown = null;
    // La base ne répond plus au moment où Meta accepte : rien n'est enregistré, comme à l'arrêt du serveur.
    const coupe = new Proxy(db, {
      get(t, k, r) {
        if (envoyes.length && (k === "update" || k === "insert" || k === "transaction"))
          throw new Error("serveur arrêté");
        return Reflect.get(t, k, r) as unknown;
      },
    });
    const f = meta(async () => (noteAvant ??= (await read(id!)).external), envoyes);
    await expect(runSocialPublisher(NOW, URL_SITE, coupe, f)).rejects.toThrow(/en échec/);
    expect(envoyes).toHaveLength(1);
    expect(noteAvant).toMatchObject({ envoi_en_cours: { id: "facebook" } });
    // L'envoi est peut-être encore en route : on attend.
    const plusTard = (min: number) => new Date(Date.now() + min * 60_000);
    await db.update(P).set({ scheduledAt: new Date(), updatedAt: new Date() }).where(eq(P.id, id!));
    expect(await runSocialPublisher(plusTard(5), URL_SITE, db, f)).toMatchObject({ waiting: 1, published: 0 });
    // Un quart d'heure après : interrompu. Rien ne repart, la personne regarde sur le réseau.
    expect(await runSocialPublisher(plusTard(16), URL_SITE, db, f)).toMatchObject({ failed: 1, published: 0 });
    expect(envoyes).toHaveLength(1);
    expect(await read(id!)).toMatchObject({
      status: "echec",
      external: { incertain_facebook: { id: "facebook" } },
      lastError: expect.stringMatching(/peut-être déjà en ligne/),
    });
    expect(await notifs(B)).toHaveLength(1);
    await retryPost(B.ctx, id!);
    expect(await runSocialPublisher(plusTard(17), URL_SITE, db, f)).toMatchObject({ published: 1 });
    expect((await read(id!)).external).toEqual({ facebook: { id: "4242", permalink: null } });
  });

  /** Page reliée à Instagram ; `repond` décide de chaque envoi (POST), les lectures réussissent. */
  const deuxReseaux = async (repond: (url: string) => Promise<unknown> | unknown, envoyes: string[]) => {
    await db
      .update(IC)
      .set({
        publicConfig: { pageId: "123456789", pageName: "P", igUserId: "777", igUsername: "p", tokenHint: "xxxx" },
      })
      .where(eq(IC.establishmentId, relie));
    const f: MetaFetcher = async (url, init) => {
      if (init.method === "POST") envoyes.push(url);
      const r = init.method === "POST" ? await repond(url) : null;
      const b = r ?? { id: "4242", post_id: "4242", status_code: "FINISHED" };
      return { status: (b as { error?: unknown }).error ? 400 : 200, text: async () => JSON.stringify(b) };
    };
    return f;
  };
  const LIMITE = { error: { code: 4, message: "limite atteinte" } };
  const surFacebook = (l: string[]) => l.filter((u) => !u.includes("/777/")).length;

  it("Facebook sans réponse, Instagram en limite : Facebook n'est envoyé qu'une fois (C12-054)", async () => {
    const envoyes: string[] = [];
    const f = await deuxReseaux((url) => {
      if (url.includes("/777/")) return LIMITE;
      throw new Error("délai dépassé");
    }, envoyes);
    const [id] = await add(post(B, relie, { networks: ["facebook", "instagram"] }));
    for (let i = 0; i < 4; i++) {
      await attendre(id!);
      await runSocialPublisher(NOW, URL_SITE, db, f);
    }
    expect(surFacebook(envoyes)).toBe(1);
    expect(await read(id!)).toMatchObject({
      status: "echec",
      lastError: expect.stringMatching(/Facebook : .*peut-être déjà en ligne/),
    });
  });

  it("annulée pendant qu'Instagram échoue : reste publiée en partie, rien ne repart (C12-054)", async () => {
    const envoyes: string[] = [];
    let id = "";
    const f = await deuxReseaux(async (url) => {
      if (!url.includes("/777/")) return null;
      await cancelPost(B.ctx, id);
      return LIMITE;
    }, envoyes);
    [id] = (await add(post(B, relie, { networks: ["facebook", "instagram"] }))) as [string];
    await runSocialPublisher(NOW, URL_SITE, db, f);
    const n = envoyes.length;
    await runSocialPublisher(NOW, URL_SITE, db, f);
    expect(envoyes).toHaveLength(n);
    expect(await read(id)).toMatchObject({ status: "partiel", external: { facebook: { id: "4242" } } });
  });

  it("corrigée et déplacée pendant l'envoi sur Facebook : Instagram attend la nouvelle version (C12-054)", async () => {
    const envoyes: string[] = [];
    let id = "";
    const f = await deuxReseaux(async (url) => {
      if (!url.includes("/777/"))
        await updatePost(B.ctx, id, {
          networks: ["facebook", "instagram"],
          caption: "Version corrigée",
          scheduledAt: "2027-06-01T10:00",
        });
      return null;
    }, envoyes);
    [id] = (await add(post(B, relie, { networks: ["facebook", "instagram"] }))) as [string];
    await runSocialPublisher(NOW, URL_SITE, db, f);
    expect(envoyes.some((u) => u.includes("/777/"))).toBe(false);
    expect(await read(id)).toMatchObject({
      status: "planifie",
      caption: "Version corrigée",
      external: { facebook: { id: "4242" } },
    });
    const apres = await runSocialPublisher(new Date("2027-06-01T09:00:00Z"), URL_SITE, db, f);
    expect(apres).toMatchObject({ published: 1 });
    expect(surFacebook(envoyes)).toBe(1);
  });

  it("envoi interrompu puis Meta débranché un jour : « regardez sur le réseau », pas « non parue » (C12-054)", async () => {
    const [id] = await add(
      post(A, sansMeta, {
        scheduledAt: ago(30),
        updatedAt: ago(30),
        external: { envoi_en_cours: { id: "facebook", at: ago(30).toISOString() } },
      }),
    );
    await runSocialPublisher(NOW, URL_SITE, db);
    expect(await read(id!)).toMatchObject({
      status: "echec",
      lastError: expect.stringMatching(/peut-être déjà en ligne/),
    });
  });

  const enPanne = async (table: string, condition: string, run: () => Promise<unknown>) => {
    await pool.query(
      `CREATE FUNCTION panne_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF ${condition} THEN RAISE EXCEPTION 'panne simulée'; END IF; RETURN NEW; END $$;
       CREATE TRIGGER panne_test BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION panne_test();`,
    );
    try {
      await run();
    } finally {
      await pool.query(`DROP TRIGGER panne_test ON ${table}; DROP FUNCTION panne_test();`);
    }
  };

  it("vieille de 40 jours, passage en échec impossible à écrire : elle ne part pas quand même", async () => {
    const [id] = await add(post(B, relie, { scheduledAt: ago(24 * 40), updatedAt: ago(24 * 40) }));
    await enPanne("audit_log", "NEW.action = 'social.post_expire'", () =>
      expect(runSocialPublisher(NOW, URL_SITE)).rejects.toThrow(/en retard/),
    );
    expect(await read(id!)).toMatchObject({ status: "planifie", external: {} });
  });

  it("actualité Google expirée : son alerte n'est jamais perdue, et l'autre restaurant continue", async () => {
    const G = schema.googlePosts;
    const actu = (t: typeof A, establishmentId: string) => ({
      organizationId: t.ctx.organizationId,
      establishmentId,
      summary: "Actualité fictive",
      source: "manuel",
      generator: "modele",
      publicToken: randomUUID(),
      status: "planifie",
      scheduledFor: ago(30),
    });
    const [chezA, chezB] = (
      await db
        .insert(G)
        .values([actu(A, sansMeta), actu(B, relie)])
        .returning({ id: G.id })
    ).map((r) => r.id);
    const etat = async (id: string) => (await db.select().from(G).where(eq(G.id, id)))[0]!.status;
    const cloche = () =>
      db.$count(
        schema.notifications,
        and(
          eq(schema.notifications.organizationId, A.ctx.organizationId),
          like(schema.notifications.title, "%Google non publi%"),
        ),
      );
    await enPanne("notifications", `NEW.organization_id = '${A.ctx.organizationId}'`, () =>
      expect(expireGoogleDrafts(NOW)).rejects.toThrow(/1 sur 2 en échec/),
    );
    expect([await etat(chezA!), await etat(chezB!)]).toEqual(["planifie", "expire"]);
    expect(await expireGoogleDrafts(NOW)).toBe(1);
    expect(await etat(chezA!)).toBe("expire");
    expect(await cloche()).toBe(1);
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

  it("statistiques : une panne chez un restaurant ne retient pas les autres, et elle est signalée (C04-406)", async () => {
    const parue = { status: "publie", publishedAt: ago(20), external: { facebook: { id: "9" } } };
    // La publication en panne passe la première : jamais lue, l'autre l'a déjà été.
    const [id] = await add(post(B, relie, { ...parue, statsAt: ago(10) }));
    const [panne] = await add(post(B, relie, parue));
    await pool.query(
      `CREATE FUNCTION panne_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.id = '${panne}' THEN RAISE EXCEPTION 'panne simulée'; END IF; RETURN NEW; END $$;
       CREATE TRIGGER panne_test BEFORE UPDATE ON social_posts FOR EACH ROW EXECUTE FUNCTION panne_test();`,
    );
    try {
      await expect(refreshSocialStats(NOW)).rejects.toThrow(/statistiques des publications : 1 sur 2 en échec/);
    } finally {
      await pool.query("DROP TRIGGER panne_test ON social_posts; DROP FUNCTION panne_test();");
    }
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

describe("vidéo Instagram préparée avant un échec ou une correction (C12-059)", () => {
  const empreinte = (t: string) => createHash("sha256").update(t).digest("hex").slice(0, 16);
  /** Instagram simulé : état de chaque conteneur ; un conteneur neuf est prêt tout de suite. */
  const instagram =
    (etats: Record<string, string>, envoyes: string[]): MetaFetcher =>
    async (url, init) => {
      const texte = decodeURIComponent(`${url} ${String(init.body ?? "")}`.replaceAll("+", " "));
      if (init.method === "POST") envoyes.push(texte);
      const lu = /\/(\d+)\?.*status_code/.exec(texte)?.[1];
      const corps = lu
        ? { status_code: etats[lu] ?? "FINISHED" }
        : { id: init.method === "POST" && url.includes("media_publish") ? "999" : "222" };
      return { status: 200, text: async () => JSON.stringify(corps) };
    };
  const reel = async (conteneur: Record<string, string>, caption = "Texte") => {
    await db
      .update(IC)
      .set({
        publicConfig: { pageId: "123456789", pageName: "P", igUserId: "777", igUsername: "p", tokenHint: "xxxx" },
      })
      .where(eq(IC.establishmentId, relie));
    const [v] = await db
      .insert(schema.socialVideos)
      .values({
        organizationId: B.ctx.organizationId,
        establishmentId: relie,
        fileName: "plat.mp4",
        mime: "video/mp4",
        size: 1,
        parts: 1,
        seconds: 8,
        status: "pret",
        publicToken: randomUUID(),
      })
      .returning({ id: schema.socialVideos.id });
    const [id] = await add(
      post(B, relie, {
        kind: "reel",
        mediaIds: [],
        videoId: v!.id,
        networks: ["instagram"],
        caption,
        external: { instagram_reel_container: { id: "111", ...conteneur } },
      }),
    );
    return id!;
  };
  const publies = (e: string[]) => e.filter((x) => x.includes("media_publish"));

  it("préparation expirée : la passe suivante en refait une et publie", async () => {
    const id = await reel({});
    const envoyes: string[] = [];
    const f = instagram({ "111": "EXPIRED" }, envoyes);
    await runSocialPublisher(NOW, URL_SITE, db, f);
    expect((await read(id)).external).toEqual({});
    if ((await read(id)).status !== "planifie") await retryPost(B.ctx, id);
    await attendre(id);
    await runSocialPublisher(new Date(NOW.getTime() + 3 * 3_600_000), URL_SITE, db, f);
    expect(await read(id)).toMatchObject({ status: "publie", external: { instagram: { id: "999" } } });
    expect(publies(envoyes)).toHaveLength(1);
  });

  it("vidéo refusée : « Nouvel essai » repart d'une nouvelle préparation", async () => {
    const id = await reel({});
    const envoyes: string[] = [];
    const f = instagram({ "111": "ERROR" }, envoyes);
    await runSocialPublisher(NOW, URL_SITE, db, f);
    expect(await read(id)).toMatchObject({ status: "echec", external: {} });
    await retryPost(B.ctx, id);
    await runSocialPublisher(NOW, URL_SITE, db, f);
    expect(await read(id)).toMatchObject({ status: "publie" });
  });

  it("légende corrigée pendant la préparation : c'est la nouvelle qui part", async () => {
    const id = await reel({ legende: empreinte("Ancien texte"), compte: "777" }, "Nouveau texte");
    const envoyes: string[] = [];
    await runSocialPublisher(NOW, URL_SITE, db, instagram({}, envoyes));
    expect(await read(id)).toMatchObject({ status: "publie" });
    expect(envoyes[0]).toContain("Nouveau texte");
    expect(publies(envoyes)[0]).toContain("creation_id=222");
  });

  it("légende corrigée alors que la vidéo est déjà en ligne : rien n'est renvoyé", async () => {
    const id = await reel({ legende: empreinte("Ancien texte"), compte: "777" }, "Nouveau texte");
    const envoyes: string[] = [];
    await runSocialPublisher(NOW, URL_SITE, db, instagram({ "111": "PUBLISHED" }, envoyes));
    expect(envoyes).toEqual([]);
    expect((await read(id)).lastError).toMatch(/déjà en ligne/);
  });

  it("autre compte Instagram relié : préparation refaite pour lui, légende inchangée gardée sinon", async () => {
    const autre = await reel({ legende: empreinte("Texte"), compte: "555" });
    const envoyes: string[] = [];
    await runSocialPublisher(NOW, URL_SITE, db, instagram({}, envoyes));
    expect(await read(autre)).toMatchObject({ status: "publie" });
    expect(publies(envoyes)[0]).toContain("creation_id=222");
    const meme = await reel({ legende: empreinte("Texte"), compte: "777" });
    envoyes.length = 0;
    await runSocialPublisher(NOW, URL_SITE, db, instagram({}, envoyes));
    expect(await read(meme)).toMatchObject({ status: "publie" });
    expect(publies(envoyes)[0]).toContain("creation_id=111");
  });
});

describe("images des publications dessinées par ALTAIR", () => {
  it("vingt visuels impossibles à dessiner ne privent pas les autres restaurants de leur image", async () => {
    const V = schema.studioVisuals;
    const visuel = async (t: typeof A, establishmentId: string, content: Record<string, unknown>) =>
      (
        await db
          .insert(V)
          .values({
            organizationId: t.ctx.organizationId,
            establishmentId,
            template: "evenement",
            format: "carre",
            title: "Fictif",
            content,
            createdBy: t.ctx.userId,
          })
          .returning({ id: V.id })
      )[0]!.id;
    const abime = await visuel(A, sansMeta, { title: { ancien: "contenu devenu illisible" } }),
      bon = await visuel(B, relie, { title: "Concert fictif" });
    const v = { mediaIds: [], imageFormat: "carre" };
    await add(...Array.from({ length: 20 }, () => post(A, sansMeta, { ...v, visualId: abime, scheduledAt: ago(5) })));
    const [attendue] = await add(post(B, relie, { ...v, visualId: bon }));
    expect(await renderPendingImages()).toBe(0);
    expect(await renderPendingImages()).toBe(1);
    expect((await read(attendue!)).image).not.toBeNull();
  });

  it("dix photos illisibles en tête n'arrêtent pas la publication automatique des suivantes", async () => {
    const { createCanvas } = await import("@napi-rs/canvas");
    const bonne = Buffer.from(await createCanvas(640, 480).encode("jpeg"));
    const M = schema.mediaAssets;
    const photo = (n: number, data: Buffer) => ({
      organizationId: B.ctx.organizationId,
      establishmentId: relie,
      title: `Photo ${n}`,
      source: "upload",
      mime: "image/jpeg",
      data,
      size: data.length,
      sha256: createHash("sha256").update(`${n}`).digest("hex"),
      createdAt: ago(100 - n),
    });
    await db.insert(M).values(Array.from({ length: 10 }, (_, n) => photo(n, Buffer.from("abîmée"))));
    const [derniere] = await db.insert(M).values(photo(11, bonne)).returning({ id: M.id });
    await saveSocialSettings(B.ctx, relie, {
      networks: ["facebook"],
      requireApproval: true,
      autoMenu: false,
      menuTime: "11:00",
      autoEvents: false,
      eventTime: "18:00",
      closureDaysBefore: 3,
      autoReviews: false,
      reviewMinRating: 5,
      reviewTime: "17:30",
      autoPhotos: true,
      photosPerWeek: 7,
      photoTime: "12:00",
    });
    expect(await generateAutoPosts(NOW)).toBeGreaterThan(0);
    for (const p of await db.select({ m: P.mediaIds }).from(P)) expect(p.m).toEqual([derniere!.id]);
  });
});

describe("ce qui retient une publication", () => {
  it("restaurant non relié et arrêt d'urgence : la raison est dite, une publication validée par une personne part", async () => {
    const seme = async (t: typeof A, lieu: string, v: Partial<typeof P.$inferInsert> = {}) =>
      (
        await db
          .insert(P)
          .values(post(t, lieu, v))
          .returning({ id: P.id })
      )[0]!.id;
    expect(await postHold(A.ctx, await seme(A, sansMeta))).toMatch(/ne sont pas reliés/);
    const main = await seme(B, relie);
    const auto = await seme(B, relie, { source: "saison" });
    const validee = await seme(B, relie, { source: "saison", approvedBy: B.ctx.userId });
    expect(await postHold(B.ctx, auto)).toBeNull();
    await db.insert(schema.automationSettings).values({ organizationId: B.ctx.organizationId, paused: true });
    expect(await postHold(B.ctx, auto)).toMatch(/^Arrêt d'urgence/);
    expect(await postHold(B.ctx, main)).toBeNull();
    expect(await postHold(B.ctx, validee)).toBeNull();
    await expect(postHold(A.ctx, main)).rejects.toThrow();
  });
});
