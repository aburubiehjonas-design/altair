/**
 * Google, tour 5 : ce qui se passe quand deux choses arrivent en même temps (fiche changée ou compte déconnecté pendant une
 * lecture, compte relié à nouveau pendant un refus, actualité validée pendant qu'un nouveau texte se prépare), avis réécrit
 * par le client, réponse déjà arrivée après une coupure, heures d'envoi. Google n'est JAMAIS appelé : faux Google injecté.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema, type DB } from "@/lib/db/pool";
import type { GoogleFetcher } from "@/lib/google/business";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  GOOGLE_ACCOUNT_PROVIDER,
  disconnectGoogleAccount,
  sealGoogleTokens,
  type HttpFetcher,
} from "@/lib/services/account/google-account";
import {
  LISTING_CHANGED,
  runGoogleReviews,
  setEstablishmentLocation,
  syncGoogleReviews,
} from "@/lib/services/marketing/google-business";
import { accessToken } from "@/lib/services/marketing/google-connection";
import { correctOnGoogle } from "@/lib/services/marketing/google-posts-en-ligne";
import { versionTexte } from "@/lib/marketing/version-vue";
import { approveGooglePost, removeFromGoogle } from "@/lib/services/marketing/google-posts";
import { regenerateSuggestion } from "@/lib/services/marketing/google-posts-brouillons";
import { saveGooglePostSettings } from "@/lib/services/marketing/google-posts-reglages";
import { AUTOPUBLISH_CONFIRMATION } from "@/lib/google/publishing";
import { saveAutopublish } from "@/lib/services/marketing/review-autopublish";
import { editScheduledReply } from "@/lib/services/marketing/avis-auto-actions";
import { oldReviewsPreview, replyToOldReviews } from "@/lib/services/marketing/avis-auto-anciens";
import { publishDueReplies } from "@/lib/services/marketing/avis-auto-publication";
import { seasonalMoments } from "@/lib/google-posts/rules";
import { marketingToday } from "@/lib/services/marketing/today";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { makeTenant, resetTestDatabase } from "./helpers";

process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client.apps.googleusercontent.com";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-client-secret";
process.env.APP_URL = "https://altair.test";

const ACCESS = "ya29.access-token-SECRET";
const L10 = "accounts/1/locations/10",
  L11 = "accounts/1/locations/11";
const IC = schema.integrationConnections,
  P = schema.reviewPublications,
  V = schema.reviews,
  G = schema.googlePosts;
const STAR = ["", "ONE", "TWO", "THREE", "FOUR", "FIVE"];
type GReview = {
  name: string;
  reviewId: string;
  starRating: string;
  reviewer: { displayName: string };
  comment: string;
  createTime: string;
  updateTime: string;
  reviewReply?: { comment: string; updateTime: string };
};
const store = new Map<string, GReview[]>();
let during: (() => Promise<void>) | null = null; // ce qui arrive pendant que Google répond
let gbpInfo: Record<string, unknown> | null = null; // fiche telle que Google la rend
let cutAfterPut = false;
let puts = 0;
const res = (status: number, body: unknown): Awaited<ReturnType<GoogleFetcher>> => ({
  status,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});
const fake: GoogleFetcher = async (url, init) => {
  const u = new URL(url);
  const hook = during;
  during = null;
  if (u.pathname === "/token") {
    await hook?.();
    return res(400, { error: "invalid_grant" });
  }
  if (u.pathname === "/v1/accounts") {
    during = hook;
    return res(200, { accounts: [{ name: "accounts/1", accountName: "Compte" }] });
  }
  if (u.pathname === "/v1/accounts/1/locations") {
    during = hook;
    return res(200, {
      locations: [
        { name: "locations/10", title: "Ancienne" },
        { name: "locations/11", title: "Nouvelle" },
      ],
    });
  }
  // Infos et chiffres de la fiche : servis seulement aux tests qui en ont besoin.
  if (gbpInfo && u.pathname === "/v1/locations/10") return res(200, gbpInfo);
  if (gbpInfo && u.hostname.startsWith("businessprofileperformance")) return res(200, {});
  const m = u.pathname.match(/^\/v4\/(accounts\/1\/locations\/\d+)\/reviews(?:\/([\w-]+))?(\/reply)?$/);
  if (!m) return res(404, {});
  const list = store.get(m[1]!) ?? [];
  if (!m[2]) {
    await hook?.();
    return res(200, { reviews: list, totalReviewCount: list.length, averageRating: 4.5 });
  }
  const r = list.find((x) => x.reviewId === m[2]);
  if (!r) return res(404, {});
  if (!m[3]) return res(200, r);
  puts++;
  r.reviewReply = { comment: (JSON.parse(init.body!) as { comment: string }).comment, updateTime: T1.toISOString() };
  if (cutAfterPut) {
    cutAfterPut = false;
    return res(503, {});
  }
  return res(200, { ...r.reviewReply, reviewReplyState: "PUBLISHED" });
};
const http: HttpFetcher = async () => ({ ok: true, status: 200, json: async () => ({}) });
let seq = 0;
function add(loc: string, rating: number, comment: string, at: Date) {
  const id = `r${++seq}`;
  const r: GReview = {
    name: `${loc}/reviews/${id}`,
    reviewId: id,
    starRating: STAR[rating]!,
    reviewer: { displayName: `Client ${seq}` },
    comment,
    createTime: at.toISOString(),
    updateTime: at.toISOString(),
  };
  store.set(loc, [...(store.get(loc) ?? []), r]);
  return r;
}
const T0 = new Date("2026-12-01T09:00:00Z"); // 10 h à Paris
const T1 = new Date("2026-12-01T10:00:00Z");
const later = (min: number, from = T0) => new Date(from.getTime() + min * 60_000);

const MOMENT = seasonalMoments("2026-12-24")[0]!;
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
const account = async () =>
  (
    await db
      .select()
      .from(IC)
      .where(and(eq(IC.organizationId, A.ctx.organizationId), eq(IC.provider, GOOGLE_ACCOUNT_PROVIDER)))
  )[0]!;
const listing = async () => (await db.select().from(IC).where(eq(IC.establishmentId, est)))[0]!;
const reviews = () => db.select().from(V).where(eq(V.establishmentId, est));
const pubs = () => db.select().from(P).where(eq(P.establishmentId, est));
const bell = async (title: RegExp) =>
  (
    await db.select().from(schema.notifications).where(eq(schema.notifications.organizationId, A.ctx.organizationId))
  ).filter((n) => title.test(n.title));
const tokens = (accessTok = ACCESS, expiresAt = "2030-01-01T00:00:00Z") =>
  sealGoogleTokens({ accessToken: accessTok, refreshToken: "1//refresh", expiresAt });
const auto5 = (min = 5) =>
  saveAutopublish(
    A.ctx,
    est,
    {
      levels: Object.fromEntries([1, 2, 3, 4, 5].map((n) => [String(n), { enabled: n >= min, delayMinutes: 60 }])),
      confirmation: AUTOPUBLISH_CONFIRMATION,
    },
    T0,
  );

beforeEach(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  store.clear();
  during = null;
  gbpInfo = null;
  puts = 0;
  await resetTestDatabase();
  A = await makeTenant("Lecture", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Lecture SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot", city: "Lyon" })).id;
  await db.insert(IC).values({
    organizationId: A.ctx.organizationId,
    establishmentId: null,
    provider: GOOGLE_ACCOUNT_PROVIDER,
    status: "connected",
    secretEnc: tokens(),
    publicConfig: {
      connectedBy: A.ctx.userId,
      connectedAt: "2026-11-01T00:00:00Z",
      account: "resto@exemple.fr",
      businessProfile: true,
      scopes: [],
    },
  });
  await db.insert(IC).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    provider: "google_business",
    status: "connected",
    publicConfig: { accountName: "accounts/1", locationName: L10, title: "Ancienne" },
  });
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});

describe("pendant une lecture chez Google", () => {
  it("fiche changée : les avis de l'ancienne ne reviennent pas, le nouveau choix reste", async () => {
    add(L10, 5, "Avis de l'ancienne fiche", T0);
    during = async () => {
      await setEstablishmentLocation(A.ctx, est, L11, T0, db, fake);
    };
    expect((await syncGoogleReviews(A.ctx, est, T0, db, fake)).error).toBe(LISTING_CHANGED);
    expect(await reviews()).toEqual([]);
    const l = await listing();
    expect(l.publicConfig).toMatchObject({ locationName: L11 });
    expect(l.lastError).toBeNull();
  });

  it("compte déconnecté : aucun avis n'est enregistré après la déconnexion", async () => {
    add(L10, 5, "Avis lu trop tard", T0);
    during = async () => {
      await disconnectGoogleAccount(A.ctx, db, http);
    };
    expect((await syncGoogleReviews(A.ctx, est, T0, db, fake)).error).toBe(LISTING_CHANGED);
    expect(await reviews()).toEqual([]);
    expect((await listing()).status).toBe("disabled");
  });

  it("fiche modifiée depuis ALTAIR : les infos restent à relire", async () => {
    during = async () => {
      const l = await listing();
      await db
        .update(IC)
        .set({ publicConfig: { ...(l.publicConfig as object), insightsRefresh: true } })
        .where(eq(IC.id, l.id));
    };
    await syncGoogleReviews(A.ctx, est, T0, db, fake);
    expect((await listing()).publicConfig).toMatchObject({ insightsRefresh: true });
  });
});

describe("ce que Google change tout seul sur la fiche", () => {
  const info = (status: string, title = "Le Bistrot") => ({
    title,
    openInfo: { status },
    storefrontAddress: { addressLines: ["2 rue Neuve"], postalCode: "69001", locality: "Lyon" },
  });
  const read = async (at: Date) => expect((await syncGoogleReviews(A.ctx, est, at, db, fake)).error).toBeNull();
  const closedAlert = async (at: Date) =>
    (await marketingToday(A.ctx, est, "2026-12-01", at, db)).alerts.filter((a) => /Google affiche/.test(a.text));

  it("renommée ou déplacée : ALTAIR suit le nom et l'adresse de Google", async () => {
    gbpInfo = info("OPEN", "Le Nouveau Bistrot");
    await read(T0);
    expect((await listing()).publicConfig).toMatchObject({
      locationName: L10,
      title: "Le Nouveau Bistrot",
      address: "2 rue Neuve, 69001 Lyon",
    });
  });

  it("infos illisibles ce jour-là : le nom connu reste", async () => {
    await read(T0);
    expect((await listing()).publicConfig).toMatchObject({ title: "Ancienne" });
  });

  it("passée « fermée » : prévenu une seule fois, rappel tant qu'elle l'est, réglé à la réouverture", async () => {
    gbpInfo = info("OPEN");
    await read(T0);
    expect(await bell(/Google affiche/)).toEqual([]);
    expect(await closedAlert(T0)).toEqual([]);

    gbpInfo = info("CLOSED_PERMANENTLY");
    const t2 = later(13 * 60);
    await read(t2);
    const [n, ...rest] = await bell(/Google affiche « Fermé définitivement » : Le Bistrot/);
    expect(rest).toEqual([]);
    expect(n).toMatchObject({ href: `/marketing-aujourdhui?e=${est}`, readAt: null });
    expect(await closedAlert(t2)).toMatchObject([{ tone: "danger" }]);
    await settleSolvedAlerts(db);
    expect((await bell(/Google affiche/))[0]!.readAt).toBeNull();

    await read(later(26 * 60)); // toujours fermée : pas de deuxième alerte
    expect(await bell(/Google affiche/)).toHaveLength(1);

    gbpInfo = info("OPEN");
    const t4 = later(39 * 60);
    await read(t4);
    expect(await closedAlert(t4)).toEqual([]);
    await settleSolvedAlerts(db);
    expect((await bell(/Google affiche/))[0]!.readAt).not.toBeNull();
  });

  it("déjà fermée le jour de la liaison : montrée sur Aujourd'hui, sans alerte", async () => {
    gbpInfo = info("CLOSED_TEMPORARILY");
    await read(T0);
    expect(await bell(/Google affiche/)).toEqual([]);
    expect(await closedAlert(T0)).toMatchObject([{ tone: "warning" }]);
  });
});

describe("accès au compte Google", () => {
  it("relié à nouveau pendant un refus de l'ancien accès : jamais remis en erreur, personne n'est alerté", async () => {
    const c = await account();
    await db
      .update(IC)
      .set({ secretEnc: tokens("vieux", "2020-01-01T00:00:00Z") })
      .where(eq(IC.id, c.id));
    during = async () => {
      await db.update(IC).set({ secretEnc: tokens() }).where(eq(IC.id, c.id));
    };
    await expect(accessToken(A.ctx.organizationId, db, fake, T0)).rejects.toThrow(/retiré/);
    expect(await account()).toMatchObject({ status: "connected", lastError: null });
    expect(await bell(/accès retiré/)).toEqual([]);
  });

  it("deux refus en même temps : une seule alerte", async () => {
    await db
      .update(IC)
      .set({ secretEnc: tokens("vieux", "2020-01-01T00:00:00Z") })
      .where(eq(IC.id, (await account()).id));
    await Promise.allSettled([1, 2, 3].map(() => accessToken(A.ctx.organizationId, db, fake, T0)));
    expect((await account()).status).toBe("error");
    expect(await bell(/accès retiré/)).toHaveLength(1);
  });

  it("la personne qui a relié Google perd ses droits : les responsables sont prévenus une fois", async () => {
    const c = await account();
    await db
      .update(IC)
      .set({ publicConfig: { ...(c.publicConfig as object), connectedBy: "00000000-0000-4000-8000-000000000000" } })
      .where(eq(IC.id, c.id));
    await runGoogleReviews(T0, db, fake);
    await runGoogleReviews(later(1), db, fake);
    expect((await account()).status).toBe("error");
    expect(await bell(/avis ne sont plus lus/)).toHaveLength(1);
  });
});

describe("réponses aux avis", () => {
  it("avis réécrit avec la même note : la réponse automatique est refaite, un avis devenu sensible est retenu", async () => {
    await auto5(3);
    const g = add(L10, 3, "Repas correct, service un peu long", later(5));
    await syncGoogleReviews(A.ctx, est, later(6), db, fake);
    expect((await pubs())[0]).toMatchObject({ status: "scheduled" });
    g.comment = "Finalement toute la famille a eu une intoxication alimentaire après ce repas";
    g.updateTime = later(20).toISOString();
    await syncGoogleReviews(A.ctx, est, later(21), db, fake);
    expect(await pubs()).toHaveLength(1);
    expect((await pubs())[0]).toMatchObject({ status: "blocked" });
    await publishDueReplies(A.ctx.organizationId, later(120), db, fake);
    expect(puts).toBe(0);
  });

  it("note baissée par le client : responsables prévenus, avec ou sans réponse en ligne ; note montée : silence", async () => {
    const a = add(L10, 5, "Parfait", T0);
    a.reviewReply = { comment: "Merci pour ces 5 étoiles !", updateTime: later(1).toISOString() };
    const b = add(L10, 4, "Bien", T0);
    const c = add(L10, 2, "Décevant", T0);
    const d = add(L10, 5, "Super", T0);
    await syncGoogleReviews(A.ctx, est, later(6), db, fake);
    for (const [g, star] of [
      [a, "ONE"],
      [b, "TWO"],
      [c, "FIVE"],
      [d, "ONE"],
    ] as const) {
      g.starRating = star;
      g.updateTime = later(20).toISOString();
    }
    // Déjà répondu sur Google depuis le changement : plus rien à revoir.
    d.reviewReply = { comment: "Nous sommes désolés", updateTime: later(25).toISOString() };
    await syncGoogleReviews(A.ctx, est, later(30), db, fake);
    const cloches = await bell(/^Avis passé de/);
    expect(cloches.map((n) => n.title).sort()).toEqual([
      "Avis passé de 4 à 2 ★ : Le Bistrot",
      "Avis passé de 5 à 1 ★ : Le Bistrot",
    ]);
    expect(cloches.find((n) => n.title.includes("à 1"))!.body).toMatch(/après votre réponse/);
    const regle = async (g: { reviewId: string }) =>
      (await reviews()).find((r) => r.externalId === g.reviewId)!.ruleAction;
    expect(await regle(a)).toBe("alerte");
    expect(await regle(c)).toBe("remercier");
    // Relecture suivante : pas de seconde alerte.
    await syncGoogleReviews(A.ctx, est, later(60), db, fake);
    expect(await bell(/^Avis passé de/)).toHaveLength(2);
  });

  it("avis réécrit, même note, qui parle maintenant d'intoxication : responsables prévenus une fois (C16-173)", async () => {
    const texte = "Toute la famille a eu une intoxication alimentaire après ce repas";
    const [a, b, c, d] = [
      add(L10, 3, "Repas correct, service un peu long", T0),
      add(L10, 1, texte, T0),
      add(L10, 2, "Décevant", T0),
      add(L10, 5, "Parfait", T0),
    ];
    c.reviewReply = { comment: "Merci de votre passage", updateTime: later(1).toISOString() };
    await syncGoogleReviews(A.ctx, est, later(6), db, fake);
    const avant = (await bell(/^Avis sensible/)).length;
    a.comment = texte;
    b.comment = `${texte}, je maintiens`; // déjà signalé
    c.comment = texte;
    d.comment = "Parfait, aucune intoxication alimentaire en dix ans"; // 5 étoiles
    for (const g of [a, b, c, d]) g.updateTime = later(20).toISOString();
    await syncGoogleReviews(A.ctx, est, later(21), db, fake);
    await syncGoogleReviews(A.ctx, est, later(60), db, fake);
    const cloches = (await bell(/^Avis sensible/)).slice(avant);
    expect(cloches).toHaveLength(2);
    expect(cloches.filter((n) => /a changé son avis après votre réponse/.test(n.body!))).toHaveLength(1);
    for (const n of cloches) expect(n.body).toMatch(/Sujet repéré dans le texte : .+\.$/);
  });

  it("avis réécrit : la réponse relue par une personne reste", async () => {
    await auto5();
    const g = add(L10, 5, "Très bon repas", later(5));
    await syncGoogleReviews(A.ctx, est, later(6), db, fake);
    await editScheduledReply(A.ctx, (await reviews())[0]!.id, "Merci, écrit par une personne.", later(7));
    g.comment = "Très bon repas, et le dessert aussi";
    g.updateTime = later(20).toISOString();
    await syncGoogleReviews(A.ctx, est, later(21), db, fake);
    expect((await pubs())[0]).toMatchObject({ status: "scheduled", text: "Merci, écrit par une personne." });
  });

  it("réponse arrivée chez Google malgré une panne : publiée, jamais envoyée deux fois", async () => {
    await auto5();
    add(L10, 5, "Très bon repas", later(5));
    await syncGoogleReviews(A.ctx, est, later(6), db, fake);
    cutAfterPut = true;
    await publishDueReplies(A.ctx.organizationId, later(70), db, fake);
    expect((await pubs())[0]).toMatchObject({ status: "failed" });
    await publishDueReplies(A.ctx.organizationId, later(90), db, fake);
    expect((await pubs())[0]).toMatchObject({ status: "published", lastError: null });
    expect((await reviews())[0]).toMatchObject({ replyOrigin: "auto" });
    expect(puts).toBe(1);
  });

  it("anciens avis demandés le soir : la suite part le lendemain à 8 h ; les réglages ne sont pas relus à chaque avis", async () => {
    for (let i = 0; i < 90; i++) add(L10, 5, `Très bon repas numéro ${i}`, later(-1440 * (i + 1)));
    await syncGoogleReviews(A.ctx, est, T0, db, fake);
    let selects = 0;
    const counted = new Proxy(db, {
      get(t, k) {
        if (k === "select") selects++;
        const v = Reflect.get(t, k) as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
      },
    }) as DB;
    expect((await oldReviewsPreview(A.ctx, est, counted)).ready).toBe(90);
    expect(selects).toBeLessThan(25);
    // 21 h 59 à Paris : 40 tout de suite, 40 le lendemain à 8 h, 10 à 8 h 01.
    const r = await replyToOldReviews(A.ctx, est, new Date("2026-12-01T20:59:00Z"));
    expect(r.scheduled).toBe(90);
    expect(r.until.toISOString()).toBe("2026-12-02T07:01:00.000Z");
  });

  it("plus de 300 anciens avis : seuls ceux de l'aperçu partent, les suivants attendent d'être relus (tour 29)", async () => {
    for (let i = 0; i < 303; i++) add(L10, 5, `Très bon repas numéro ${i}`, later(-1440 - (i % 7)));
    await syncGoogleReviews(A.ctx, est, T0, db, fake);
    const p = await oldReviewsPreview(A.ctx, est);
    expect(p).toMatchObject({ total: 303, examined: 300, ready: 300 });
    expect(await replyToOldReviews(A.ctx, est, later(5))).toMatchObject({ scheduled: 300, remaining: 3 });
    expect((await pubs()).map((x) => x.reviewId).sort()).toEqual(p.items.map((i) => i.reviewId).sort());
    expect(await replyToOldReviews(A.ctx, est, later(60))).toMatchObject({ scheduled: 3, remaining: 0 });
  });
});

describe("actualités Google", () => {
  const draft = async (over: Partial<typeof G.$inferInsert> = {}) =>
    (
      await db
        .insert(G)
        .values({
          organizationId: A.ctx.organizationId,
          establishmentId: est,
          source: "saison",
          generator: "modele",
          facts: { source: "saison", key: MOMENT.code, moment: MOMENT },
          topicType: "STANDARD",
          summary: "Un texte d'hiver relu par une personne.",
          publicToken: `jeton-${++seq}`,
          scheduledFor: later(600),
          status: "brouillon",
          ...over,
        })
        .returning()
    )[0]!;

  it("validée pendant qu'un autre texte se prépare : le texte validé reste et part", async () => {
    const p = await draft();
    const slow = new Proxy(db, {
      get(t, k) {
        if (k === "transaction")
          return async (fn: Parameters<DB["transaction"]>[0]) => {
            await approveGooglePost(A.ctx, p.id, T0);
            return t.transaction(fn);
          };
        const v = Reflect.get(t, k) as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
      },
    }) as DB;
    await expect(regenerateSuggestion(A.ctx, p.id, T0, slow)).rejects.toThrow(/rechargez/);
    const [after] = await db.select().from(G).where(eq(G.id, p.id));
    expect(after).toMatchObject({ status: "planifie", summary: p.summary });
  });

  it("déjà supprimée sur Google : « Retirer » la marque retirée au lieu d'une erreur sans fin", async () => {
    const p = await draft({ status: "publie", googleName: `${L10}/localPosts/p1`, publishedAt: T0 });
    await removeFromGoogle(A.ctx, p.id, T0, db, fake);
    expect((await db.select().from(G).where(eq(G.id, p.id)))[0]!.status).toBe("retire");
  });

  it("texte corrigé en ligne : envoyé à Google, relu ensuite, jamais par-dessus la correction d'un collègue", async () => {
    const p = await draft({
      status: "publie",
      googleName: `${L10}/localPosts/p2`,
      googleState: "LIVE",
      publishedAt: T0,
    });
    const sent: { method: string; url: string; body?: string }[] = [];
    const ok: GoogleFetcher = async (url, init) => {
      if (init.method !== "PATCH") return fake(url, init);
      sent.push({ method: init.method, url, body: init.body });
      return {
        status: 200,
        headers: { get: () => null } as never,
        text: async () => JSON.stringify({ name: p.googleName, state: "PROCESSING" }),
      };
    };
    const vue = versionTexte(p.summary);
    const read = async () => (await db.select().from(G).where(eq(G.id, p.id)))[0]!;
    expect(await correctOnGoogle(A.ctx, p.id, p.summary, vue, T0, db, ok)).toBe(false);
    await expect(correctOnGoogle(A.ctx, p.id, "Court", vue, T0, db, ok)).rejects.toThrow(/trop court/);
    expect(sent).toHaveLength(0);
    expect(await correctOnGoogle(A.ctx, p.id, "La fondue est à 24 € ce soir.", vue, T0, db, ok)).toBe(true);
    expect(sent).toHaveLength(1);
    expect(await read()).toMatchObject({
      status: "publie",
      googleState: "PROCESSING",
      summary: "La fondue est à 24 € ce soir.",
    });
    await expect(correctOnGoogle(A.ctx, p.id, "Un autre texte encore.", vue, T0, db, ok)).rejects.toThrow(
      /quelqu'un d'autre/,
    );
    const gone: GoogleFetcher = async (url, init) =>
      init.method === "PATCH"
        ? { status: 404, headers: { get: () => null } as never, text: async () => "{}" }
        : fake(url, init);
    await expect(correctOnGoogle(A.ctx, p.id, "Un autre texte encore.", "", T0, db, gone)).rejects.toThrow(
      /n'est plus sur Google/,
    );
    expect((await read()).summary).toBe("La fondue est à 24 € ce soir.");
    // Deux personnes au même moment : une seule correction part, et ALTAIR garde le texte qui est sur Google (C21-262).
    sent.length = 0;
    const avant = (await read()).summary;
    const deux = await Promise.allSettled(
      ["Texte de la première personne.", "Texte de la seconde personne."].map((t) =>
        correctOnGoogle(A.ctx, p.id, t, versionTexte(avant), T0, db, ok),
      ),
    );
    expect(deux.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(String((deux.find((x) => x.status === "rejected") as PromiseRejectedResult).reason)).toMatch(
      /quelqu'un d'autre/,
    );
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent)).toContain((await read()).summary);
    // Double appui : envoyée une seule fois, sans message d'erreur.
    sent.length = 0;
    const memes = await Promise.all(
      [1, 2].map(() => correctOnGoogle(A.ctx, p.id, "La fondue est à 24 € ce soir.", "", T0, db, ok)),
    );
    expect(memes.filter(Boolean)).toHaveLength(1);
    expect(sent).toHaveLength(1);
    const waiting = await draft();
    await expect(correctOnGoogle(A.ctx, waiting.id, "Un autre texte encore.", "", T0, db, ok)).rejects.toThrow(
      /Seule une/,
    );
  });

  it("heure automatique hors de 8 h à 22 h refusée (l'actualité expirerait sans partir)", async () => {
    const s = (postTime: string) =>
      saveGooglePostSettings(A.ctx, est, {
        enabled: true,
        scheduleMode: "per_week",
        weekdays: [],
        perWeek: 2,
        postTime,
        leadHours: 48,
        srcHours: true,
        reviewMinRating: 5,
      });
    await expect(s("22:30")).rejects.toThrow(/8 h et 22 h/);
    await expect(s("07:59")).rejects.toThrow(/8 h et 22 h/);
    await s("21:30");
  });
});
