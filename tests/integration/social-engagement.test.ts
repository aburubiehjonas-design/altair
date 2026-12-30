import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createHash } from "node:crypto";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveMetaConnection } from "@/lib/services/marketing/social-connexion";
import {
  commentsWaiting,
  copyPostToEstablishments,
  copyTargets,
  getCompetitorBenchmark,
  getCompetitors,
  listRecentComments,
  replyToPostComment,
  saveCompetitors,
  setCommentAside,
} from "@/lib/services/marketing/social-engagement";
import { cancelPost } from "@/lib/services/marketing/social";
import type { MetaFetcher } from "@/lib/social/meta";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives ; transport Meta fictif (ALTAIR_META_TRANSPORT=mock), aucune requête réseau.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, est3: string, post: string;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const NOW = new Date("2026-12-20T10:00:00Z");
const TOKEN = "EAAB" + "x".repeat(60);
const P = schema.socialPosts;

async function photo(establishmentId: string | null) {
  const data = Buffer.from(`jpeg-${establishmentId}-${Math.random()}`);
  const [m] = await db
    .insert(schema.mediaAssets)
    .values({
      organizationId: A.org.id,
      establishmentId,
      title: "Tartare",
      source: "upload",
      mime: "image/jpeg",
      data,
      size: data.length,
      sha256: createHash("sha256").update(data).digest("hex"),
    })
    .returning({ id: schema.mediaAssets.id });
  return m!.id;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Réseaux 4", "owner", ["marketing"]);
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Réseaux SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Soleil", city: "Paris", postalCode: "75011" }))
    .id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Lune", city: "Paris", postalCode: "75003" }))
    .id;
  est3 = (await createEstablishment(A.ctx, { companyId: co.id, name: "L'Étoile", city: "Lyon" })).id;
  expect(await saveMetaConnection(A.ctx, est, TOKEN, "123456789")).toEqual({ ok: true, error: null });
  const shared = await photo(null);
  const [p] = await db
    .insert(P)
    .values({
      organizationId: A.org.id,
      establishmentId: est,
      source: "manuel",
      kind: "post",
      mediaIds: [shared],
      networks: ["instagram", "facebook"],
      caption: "Ce soir au Soleil, tartare maison ! Paris 11e #LeSoleil #bistrot",
      scheduledAt: new Date("2026-12-18T17:00:00Z"),
      publishedAt: new Date("2026-12-18T17:00:05Z"),
      status: "publie",
      publicToken: "t".repeat(32),
      external: { instagram: { id: "17900000000001" }, facebook: { id: "123456789_42", permalink: null } },
    })
    .returning({ id: P.id });
  post = p!.id;
});
afterAll(async () => {
  await pool.end();
});

describe("commentaires (v0.699)", () => {
  it("lit les commentaires des publications récentes, repère ceux déjà répondus", async () => {
    const ig = await listRecentComments(A.ctx, est, "instagram", NOW);
    expect(ig!.error).toBeNull();
    expect(ig!.posts).toHaveLength(1);
    expect(ig!.posts[0]!.comments.map((c) => [c.author, c.answered])).toEqual([
      ["julie.m", false],
      ["marc_75", true],
    ]);
    expect(ig!.toAnswer).toBe(1);
    const both = await listRecentComments(A.ctx, est, null, NOW);
    expect(both!.posts.map((p) => p.network)).toEqual(["instagram", "facebook"]);
    // Rien de relié : null ; publication de plus de 30 jours : ignorée.
    expect(await listRecentComments(A.ctx, est2, null, NOW)).toBeNull();
    expect((await listRecentComments(A.ctx, est, null, new Date("2027-02-01T10:00:00Z")))!.posts).toHaveLength(0);
  });

  it("répond à un commentaire de la publication (personne, audit) ; refuse un commentaire étranger et sans droit", async () => {
    const ig = (await listRecentComments(A.ctx, est, "instagram", NOW))!.posts[0]!.comments[0]!;
    const calls: string[] = [];
    const spy: MetaFetcher = async (url, init) => {
      calls.push(`${init.method} ${new URL(url).pathname}`);
      const u = new URL(url);
      if (init.method === "POST") return { status: 200, text: async () => JSON.stringify({ id: "178199" }) };
      return {
        status: 200,
        text: async () =>
          JSON.stringify({
            data: [{ id: ig.id, text: ig.text, username: "julie.m", timestamp: ig.createdAt, path: u.pathname }],
          }),
      };
    };
    await expect(
      replyToPostComment(as("viewer"), { postId: post, network: "instagram", commentId: ig.id, message: "Merci !" }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      replyToPostComment(A.ctx, { postId: post, network: "instagram", commentId: "999", message: "Merci" }, db, spy),
    ).rejects.toThrow(/Commentaire introuvable/);
    await expect(
      replyToPostComment(A.ctx, { postId: post, network: "instagram", commentId: ig.id, message: "  " }, db, spy),
    ).rejects.toThrow(/vide/);
    // Collée trop longue : refusée avec le compte, jamais coupée (appli MARKETING, tour 34).
    await expect(
      replyToPostComment(
        A.ctx,
        { postId: post, network: "instagram", commentId: ig.id, message: "a".repeat(2201) },
        db,
        spy,
      ),
    ).rejects.toThrow(/2.201 caractères, 2.200 au plus/);
    await expect(
      replyToPostComment(B.ctx, { postId: post, network: "instagram", commentId: ig.id, message: "Merci" }),
    ).rejects.toThrow(/introuvable/);
    const id = await replyToPostComment(
      A.ctx,
      { postId: post, network: "instagram", commentId: ig.id, message: "Oui, ouverts dimanche midi !" },
      db,
      spy,
    );
    expect(id).toBe("178199");
    expect(calls.at(-1)).toBe(`POST /v25.0/${ig.id}/replies`);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "social.comment_reply")));
    expect(audit).toHaveLength(1);
  });

  it("commentaire sans réponse à faire : mis de côté, remis, et de retour si le client écrit encore (tour 124)", async () => {
    const read = async (f?: MetaFetcher) => {
      const r = (await listRecentComments(A.ctx, est, "instagram", NOW, db, f))!;
      return { n: r.toAnswer, c: r.posts[0]!.comments[0]! };
    };
    const { n, c } = await read();
    expect([n, c.setAside]).toEqual([1, false]);
    const input = { postId: post, network: "instagram", commentId: c.id, aside: true };
    await expect(setCommentAside(as("viewer"), input)).rejects.toThrow(PermissionDeniedError);
    await expect(setCommentAside(B.ctx, input)).rejects.toThrow(/introuvable/);
    await expect(setCommentAside(A.ctx, { ...input, commentId: "<b>" })).rejects.toThrow(/introuvable/);
    // L'écran Aujourd'hui dit le même nombre, tout de suite après le geste (tour 125).
    const today = async () => (await commentsWaiting(A.ctx, est, NOW)).find((x) => x.network === "instagram")!.n;
    expect(await today()).toBe(1);
    await setCommentAside(A.ctx, input);
    expect(await today()).toBe(0);
    expect(await commentsWaiting(A.ctx, est2, NOW)).toEqual([]);
    const down: MetaFetcher = async () => ({ status: 500, text: async () => "{}" });
    expect((await commentsWaiting(A.ctx, est, NOW, db, down)).map((x) => x.n)).toEqual([null, null]);
    expect(await read()).toMatchObject({ n: 0, c: { setAside: true, answered: false } });
    // Le client écrit de nouveau sous son commentaire : il redevient à répondre.
    const again: MetaFetcher = async () => ({
      status: 200,
      text: async () =>
        JSON.stringify({
          data: [
            {
              id: c.id,
              text: c.text,
              username: "julie.m",
              timestamp: c.createdAt,
              replies: {
                data: [
                  { username: "altair_test", text: "Merci", timestamp: c.createdAt },
                  {
                    username: "julie.m",
                    text: "Et dimanche ?",
                    timestamp: new Date(Date.now() + 60_000).toISOString(),
                  },
                ],
              },
            },
          ],
        }),
    });
    expect((await read(again)).n).toBe(1);
    await setCommentAside(A.ctx, { ...input, aside: false });
    expect((await read()).n).toBe(1);
  });

  it("question posée juste après notre réponse : une deuxième réponse peut partir (tour 89)", async () => {
    const c = { id: "17800000000888", text: "Ouvert samedi ?", username: "ana", timestamp: "2026-12-19T10:00:00+0000" };
    const replies: { username: string; text: string; timestamp: string }[] = [];
    let sent = 0;
    const f: MetaFetcher = async (_url, init) => ({
      status: 200,
      text: async () =>
        JSON.stringify(
          init.method === "POST" ? { id: `1799${++sent}` } : { data: [{ ...c, replies: { data: replies } }] },
        ),
    });
    const go = (message: string) =>
      replyToPostComment(A.ctx, { postId: post, network: "instagram", commentId: c.id, message }, db, f);
    await go("Oui !");
    replies.push({ username: "altair_test", text: "Oui !", timestamp: new Date(Date.now() - 1000).toISOString() });
    await expect(go("Oui, oui !")).rejects.toThrow(/déjà une réponse/);
    replies.push({ username: "ana", text: "Et dimanche ?", timestamp: new Date(Date.now() + 1000).toISOString() });
    await go("Dimanche aussi.");
    expect(sent).toBe(2);
  });

  it("ne répond jamais deux fois au même commentaire (déjà répondu par la page)", async () => {
    const done = (await listRecentComments(A.ctx, est, "instagram", NOW))!.posts[0]!.comments.find((c) => c.answered)!;
    await expect(
      replyToPostComment(A.ctx, { postId: post, network: "instagram", commentId: done.id, message: "Merci encore" }),
    ).rejects.toThrow(/déjà une réponse/);
  });

  it("deux personnes au même instant, ou une réponse que Meta ne montre pas encore : une seule part (tour 51)", async () => {
    const c = { id: "17800000000777", text: "Ouvert lundi ?", username: "lea", timestamp: "2026-12-19T10:00:00+0000" };
    let sent = 0;
    const lent: MetaFetcher = async (_url, init) => {
      await new Promise((ok) => setTimeout(ok, 50));
      if (init.method === "POST") return { status: 200, text: async () => JSON.stringify({ id: `1782${++sent}` }) };
      return { status: 200, text: async () => JSON.stringify({ data: [c] }) };
    };
    const go = (message: string) =>
      replyToPostComment(A.ctx, { postId: post, network: "instagram", commentId: c.id, message }, db, lent);
    const both = await Promise.allSettled([go("Oui !"), go("Oui, dès midi.")]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(String((both.find((r) => r.status === "rejected") as PromiseRejectedResult).reason)).toMatch(
      /déjà en train/,
    );
    await expect(go("Oui, encore")).rejects.toThrow(/déjà une réponse/);
    expect(sent).toBe(1);
  });
});

describe("recopier une publication (v0.699)", () => {
  it("copie à valider dans chaque établissement, texte adapté, jamais deux fois", async () => {
    const collegue = await createUser({
      email: "collegue@test.local",
      displayName: "Collègue",
      password: "MotDePasseTest-123",
    });
    await db
      .insert(schema.memberships)
      .values({ userId: collegue, organizationId: A.ctx.organizationId, role: "director", allEstablishments: true });
    expect((await copyTargets(A.ctx, est)).map((t) => t.name).sort()).toEqual(["L'Étoile", "La Lune"]);
    // La Lune ferme ce jour-là : la copie se fait, la réponse et l'alerte le disent (C04-307).
    await db.insert(schema.reservationExceptions).values({
      organizationId: A.org.id,
      establishmentId: est2,
      day: "2026-12-20",
      closed: true,
      createdBy: A.ctx.userId,
    });
    // Deux appuis en même temps : un seul crée les copies, l'autre les trouve déjà faites (C04-087).
    const both = await Promise.all(
      [1, 2].map(() => copyPostToEstablishments(A.ctx, { postId: post, establishmentIds: [est2, est3] }, NOW)),
    );
    const r = both.find((x) => x.created)!;
    expect(r).toMatchObject({ created: 2, skipped: 0, closed: ["La Lune"] });
    expect(both.find((x) => x !== r)).toMatchObject({ created: 0, skipped: 2 });
    // Date passée : demain à la même heure, au plus tôt dans une heure.
    expect(r.scheduledAt.toISOString()).toBe("2026-12-20T17:00:00.000Z");
    const copies = await db
      .select()
      .from(P)
      .where(eq(P.sourceKey, `copie:${post}`));
    expect(copies.every((c) => c.status === "a_valider" && c.approvedBy === null)).toBe(true);
    // L'équipe est prévenue une fois par copie, pas la personne qui copie (C04-260).
    const N = schema.notifications;
    const told = await db.select({ user: N.userId, href: N.href }).from(N).where(eq(N.kind, "social_a_valider"));
    expect(told.map((t) => [t.user, t.href!.split("?")[0]]).sort()).toEqual(
      copies.map((c) => [collegue, `/reseaux-sociaux/${c.id}`]).sort(),
    );
    const bodies = await db.select({ href: N.href, body: N.body }).from(N).where(eq(N.kind, "social_a_valider"));
    const lune = copies.find((c) => c.establishmentId === est2)!;
    expect(bodies.filter((b) => b.body!.includes("noté fermé")).map((b) => b.href!.split("?")[0])).toEqual([
      `/reseaux-sociaux/${lune.id}`,
    ]);
    expect(lune.caption).toBe("Ce soir à La Lune, tartare maison ! Paris 3e #LaLune #bistrot");
    expect(copies.find((c) => c.establishmentId === est3)!.caption).toMatch(/Lyon #LÉtoile/);
    expect(await copyPostToEstablishments(A.ctx, { postId: post, establishmentIds: [est2] }, NOW)).toMatchObject({
      created: 0,
      skipped: 1,
    });
  });

  it("copie annulée là-bas puis recopiée : elle revient à valider, sans doublon (C04-401)", async () => {
    const here = and(eq(P.sourceKey, `copie:${post}`), eq(P.establishmentId, est2));
    const [before] = await db.select().from(P).where(here);
    await cancelPost(A.ctx, before!.id);
    await db.update(P).set({ caption: "Ancien texte" }).where(eq(P.id, before!.id));
    expect(await copyPostToEstablishments(A.ctx, { postId: post, establishmentIds: [est2, est3] }, NOW)).toMatchObject({
      created: 1,
      skipped: 1,
    });
    const after = await db.select().from(P).where(here);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id: before!.id, status: "a_valider", approvedBy: null, caption: before!.caption });
  });

  it("une photo rangée dans l'établissement devient commune ; refuse une photo retirée, un autre compte, sans droit (C04-449)", async () => {
    const own = await photo(est);
    const [p] = await db
      .insert(P)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        source: "manuel",
        kind: "post",
        mediaIds: [own],
        networks: ["instagram"],
        caption: "Photo du Soleil",
        scheduledAt: new Date("2026-12-22T17:00:00Z"),
        status: "planifie",
        publicToken: "u".repeat(32),
      })
      .returning({ id: P.id });
    const M = schema.mediaAssets;
    const lieu = async () => (await db.select({ e: M.establishmentId }).from(M).where(eq(M.id, own)))[0]!.e;
    await db.update(M).set({ archivedAt: NOW }).where(eq(M.id, own));
    await expect(copyPostToEstablishments(A.ctx, { postId: p!.id, establishmentIds: [est2] }, NOW)).rejects.toThrow(
      /remettez-la/,
    );
    expect(await lieu()).toBe(est);
    await db.update(M).set({ archivedAt: null }).where(eq(M.id, own));
    const copy = { postId: p!.id, establishmentIds: [est2] };
    expect(await copyPostToEstablishments(A.ctx, copy, NOW)).toMatchObject({ created: 1 });
    // L'autre restaurant voit la photo et peut valider sa copie.
    expect(await lieu()).toBeNull();
    const [c] = await db
      .select({ id: P.id, mediaIds: P.mediaIds })
      .from(P)
      .where(and(eq(P.sourceKey, `copie:${p!.id}`), eq(P.establishmentId, est2)));
    expect(c!.mediaIds).toEqual([own]);
    await expect(copyPostToEstablishments(A.ctx, { postId: post, establishmentIds: [] }, NOW)).rejects.toThrow(
      /au moins un autre/,
    );
    await expect(copyPostToEstablishments(B.ctx, { postId: post, establishmentIds: [est2] }, NOW)).rejects.toThrow(
      /introuvable/,
    );
    await expect(
      copyPostToEstablishments(as("viewer"), { postId: post, establishmentIds: [est2] }, NOW),
    ).rejects.toThrow(PermissionDeniedError);
  });
});

describe("comparer son compte Instagram (v0.699)", () => {
  it("enregistre 5 comptes au plus (sans @ ni le sien) et compare en direct", async () => {
    await expect(saveCompetitors(A.ctx, est, "@bon, pas un nom!")).rejects.toThrow(/invalide/);
    await expect(saveCompetitors(A.ctx, est, "a1 a2 a3 a4 a5 a6")).rejects.toThrow(/5 comptes/);
    expect(
      await saveCompetitors(A.ctx, est, "@Bistrot_Voisin, https://www.instagram.com/brasserie.coin/ altair_test"),
    ).toEqual(["bistrot_voisin", "brasserie.coin"]);
    expect(await getCompetitors(as("viewer"), est)).toEqual(["bistrot_voisin", "brasserie.coin"]);
    await expect(saveCompetitors(as("viewer"), est, "x")).rejects.toThrow(PermissionDeniedError);
    const b = (await getCompetitorBenchmark(A.ctx, est))!;
    expect(b.error).toBeNull();
    expect(b.own!.username).toBe("altair_test");
    expect(b.others.map((o) => o.username)).toEqual(["bistrot_voisin", "brasserie.coin"]);
    for (const o of [b.own!, ...b.others]) {
      expect("error" in o).toBe(false);
      if (!("error" in o)) expect(o.perWeek).toMatch(/^\d+,\d$/);
    }
    expect(b.findings.length).toBeGreaterThan(0);
    // Un compte non professionnel : message lisible pour ce compte seulement.
    const notPro: MetaFetcher = async (url) =>
      /bistrot_voisin/.test(decodeURIComponent(url))
        ? {
            status: 400,
            text: async () => JSON.stringify({ error: { code: 110, message: "Invalid user id" } }),
          }
        : {
            status: 200,
            text: async () =>
              JSON.stringify({ business_discovery: { username: "x", followers_count: 10, media: { data: [] } } }),
          };
    const b2 = (await getCompetitorBenchmark(A.ctx, est, db, notPro))!;
    expect(b2.others[0]).toMatchObject({
      username: "bistrot_voisin",
      error: expect.stringMatching(/non professionnel/),
    });
    expect(await getCompetitorBenchmark(A.ctx, est2)).toBeNull();
  });
});

describe("accès Meta illisible (tour 6 Marketing)", () => {
  it("la page s'affiche sans erreur et la connexion passe « en erreur, à relier »", async () => {
    const IC = schema.integrationConnections;
    await db
      .update(IC)
      .set({ secretEnc: "v1:illisible" })
      .where(and(eq(IC.organizationId, A.org.id), eq(IC.provider, "meta"), eq(IC.establishmentId, est)));
    expect(await listRecentComments(A.ctx, est, null, NOW)).toBeNull();
    const [c] = await db
      .select({ status: IC.status, lastError: IC.lastError })
      .from(IC)
      .where(and(eq(IC.organizationId, A.org.id), eq(IC.provider, "meta"), eq(IC.establishmentId, est)));
    expect(c).toMatchObject({ status: "error", lastError: expect.stringMatching(/reliez de nouveau/) });
  });
});

describe("tour 19 : rien d'annoncé à tort", () => {
  beforeAll(async () => {
    expect(await saveMetaConnection(A.ctx, est, TOKEN, "123456789")).toEqual({ ok: true, error: null });
  });

  it("dit combien de publications n'ont pas été lues, sans compter celles de l'autre réseau", async () => {
    const at = (h: number) => new Date(Date.UTC(2027, 5, 10, h));
    await db.insert(P).values(
      Array.from({ length: 23 }, (_, i) => ({
        organizationId: A.org.id,
        establishmentId: est,
        source: "manuel" as const,
        kind: "post" as const,
        networks: i < 11 ? ["facebook"] : ["instagram"],
        caption: `Plat ${i}`,
        scheduledAt: at(23 - i),
        publishedAt: at(23 - i),
        status: "publie" as const,
        publicToken: `${i}`.padStart(32, "k"),
        external: { [i < 11 ? "facebook" : "instagram"]: { id: i < 11 ? `123456789_9${i}` : `179000000009${i}` } },
      })),
    );
    const r = await listRecentComments(A.ctx, est, "instagram", new Date("2027-06-12T10:00:00Z"));
    expect(r!.posts).toHaveLength(10);
    expect(r!.notRead).toBe(2);
  });

  it("lit cinq publications à la fois, dans l'ordre, et montre un commentaire sans texte (tour 38)", async () => {
    let now = 0,
      max = 0;
    const lent: MetaFetcher = async (url) => {
      const id = new URL(url).pathname.split("/")[2]!;
      max = Math.max(max, ++now);
      // La première répond en dernier : l'ordre affiché reste celui des publications.
      await new Promise((r) => setTimeout(r, id.endsWith("911") ? 60 : 10));
      now--;
      const data = id.endsWith("911") ? [{ id: "555", username: "julie.m", timestamp: "2027-06-11T10:00:00Z" }] : [];
      return { status: 200, text: async () => JSON.stringify({ data }) };
    };
    const r = await listRecentComments(A.ctx, est, "instagram", new Date("2027-06-12T10:00:00Z"), db, lent);
    expect(max).toBe(5);
    expect(r!.posts.map((p) => p.caption)).toEqual(Array.from({ length: 10 }, (_, i) => `Plat ${i + 11}`));
    expect(r!.posts[0]!.comments[0]!.text).toMatch(/sans texte/);
    expect(r!.toAnswer).toBe(1);
  });

  it("copie d'une publication d'été recopiée en hiver : même heure de Paris", async () => {
    const [p] = await db
      .insert(P)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        source: "manuel",
        kind: "post",
        mediaIds: [await photo(null)],
        networks: ["instagram"],
        caption: "Terrasse",
        scheduledAt: new Date("2026-07-10T16:00:00Z"), // 18 h à Paris (été)
        status: "publie",
        publicToken: "z".repeat(32),
        external: {},
      })
      .returning({ id: P.id });
    const c = await copyPostToEstablishments(A.ctx, { postId: p!.id, establishmentIds: [est2] }, NOW);
    expect(c.scheduledAt.toISOString()).toBe("2026-12-20T17:00:00.000Z"); // 18 h à Paris (hiver)
  });

  it("comparaison : son propre compte illisible est annoncé, pas masqué", async () => {
    await saveCompetitors(A.ctx, est, "@voisin");
    const f: MetaFetcher = async (url) => {
      const own = decodeURIComponent(url).includes("username(altair_test)");
      const u = decodeURIComponent(url).replace(/\+/g, " ");
      if (u.includes("business_discovery") && !own)
        return {
          status: 200,
          text: async () =>
            JSON.stringify({ business_discovery: { username: "voisin", followers_count: 10, media_count: 1 } }),
        };
      return { status: 500, text: async () => JSON.stringify({ error: { message: "panne", code: 2 } }) };
    };
    const b = await getCompetitorBenchmark(A.ctx, est, db, f);
    expect(b!.own).toBeNull();
    expect(b!.error).toMatch(/Votre compte Instagram n'a pas pu être lu/);
    expect(b!.others).toHaveLength(1);
  });
});
