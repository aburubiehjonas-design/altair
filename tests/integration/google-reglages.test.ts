/** Réglages des publications Google (audit 360°, chantier 21, tour 16) : réponses par note, rythme des actualités, connexion. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import type { GoogleFetcher } from "@/lib/google/business";
import { CHAMPS_LUS, champsLus } from "@/lib/web/saisie-fusion";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { GOOGLE_ACCOUNT_PROVIDER, sealGoogleTokens } from "@/lib/services/account/google-account";
import { LEVEL_KEYS } from "@/lib/services/marketing/avis-auto-commun";
import { getAutopublish } from "@/lib/services/marketing/review-autopublish";
import { replyHold } from "@/lib/services/marketing/avis-auto-actions";
import { marketingToday } from "@/lib/services/marketing/today";
import { generateGooglePostDrafts } from "@/lib/services/marketing/google-posts-brouillons";
import { createGooglePost } from "@/lib/services/marketing/google-posts";
import {
  getGooglePostSettings,
  googlePostNothingToTell,
  saveGooglePostSettings,
  setGooglePostAutopublish,
} from "@/lib/services/marketing/google-posts-reglages";
import { publishDueGooglePosts } from "@/lib/services/marketing/google-posts-envoi";
import { makeTenant, resetTestDatabase } from "./helpers";

process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client.apps.googleusercontent.com";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-client-secret";
process.env.APP_URL = "https://altair.test";

let ctx: AccessContext;
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock("@/lib/auth/session", () => ({
  requirePage: async () => ({
    ctx,
    user: { id: ctx.userId },
    org: { id: ctx.organizationId, visibleModules: null, packs: ["marketing"] },
  }),
}));

const { publishNowAction, saveReplyRulesAction } = await import("@/app/(app)/reputation/google-actions");
const { default: ConnectionsPage } = await import("@/app/(app)/administration/connexions/page");
const { publishGooglePostNowAction, saveGooglePostSettingsAction } =
  await import("@/app/(app)/reputation/actualites-actions");

const IC = schema.integrationConnections,
  A = schema.reviewAutopublish,
  S = schema.googlePostSettings,
  RS = schema.reservationSettings;
const T = new Date("2026-12-01T08:00:00Z"); // mardi, 9 h à Paris
const OLD = "ancienjetonancienjeton12",
  NEW = "nouveaujetonnouveaujet12";
const link = (token: string) => `https://altair.test/reserver/${token}/bouton/actualites`;
const SETTINGS = {
  enabled: true,
  scheduleMode: "weekdays" as const,
  weekdays: [3],
  perWeek: 2,
  postTime: "10:00",
  leadHours: 48,
  srcHours: true,
  srcBestSellers: false,
  srcSeasonal: true,
  srcReviews: true,
  srcPhotos: true,
  reviewMinRating: 5,
  defaultCtaType: "BOOK",
  defaultCtaUrl: link(OLD),
  language: "fr" as const,
};
let est: string;
const form = (o: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) for (const x of [v].flat()) f.append(k, x);
  return f;
};
const IDLE = { status: "idle" as const, message: "" };
/** Page « Réponses aux avis » : cases affichées cochées, puis cases cochées à l'envoi. */
const replies = (was: string, now: string) =>
  saveReplyRulesAction(
    IDLE,
    form({
      establishmentId: est,
      [CHAMPS_LUS]: champsLus(Object.fromEntries(LEVEL_KEYS.map((k) => [`text_${k}`, ""]))),
      ...Object.fromEntries(LEVEL_KEYS.map((k) => [`text_${k}`, ""])),
      ...Object.fromEntries(LEVEL_KEYS.map((k) => [`autoWas_${k}`, was.includes(k) ? "on" : ""])),
      ...Object.fromEntries(LEVEL_KEYS.filter((k) => now.includes(k)).map((k) => [`auto_${k}`, "on"])),
    }),
  );
const active = async () => {
  const a = await getAutopublish(ctx, est);
  return LEVEL_KEYS.filter((k) => a.levels[k].enabled).join("");
};

beforeAll(async () => {
  await resetTestDatabase();
  const t = await makeTenant("Reglages", "owner", ["marketing"]);
  ctx = t.ctx;
  const co = await createCompany(ctx, { legalName: "Zinc SAS" });
  est = (await createEstablishment(ctx, { companyId: co.id, name: "Le Zinc", city: "Lyon" })).id;
  await db.insert(IC).values([
    {
      organizationId: ctx.organizationId,
      establishmentId: null,
      provider: GOOGLE_ACCOUNT_PROVIDER,
      status: "connected",
      secretEnc: sealGoogleTokens({
        accessToken: "jeton-test",
        refreshToken: "1//test",
        expiresAt: "2030-01-01T00:00:00Z",
      }),
      publicConfig: { connectedBy: t.userId, businessProfile: true, scopes: [] },
    },
    {
      organizationId: ctx.organizationId,
      establishmentId: est,
      provider: "google_business",
      status: "connected",
      publicConfig: { accountName: "accounts/1", locationName: "accounts/1/locations/10", title: "Le Zinc" },
    },
  ]);
  await db.insert(RS).values({
    organizationId: ctx.organizationId,
    establishmentId: est,
    onlineEnabled: true,
    onlineToken: OLD,
  });
});
afterAll(async () => {
  await pool.end();
});

describe("réponses par note", () => {
  it("dit exactement quelles notes partent seules et lesquelles attendent", async () => {
    expect((await replies("", "542")).message).toMatch(/: 5, 4, 2 ★\. Les avis 1 ★, sensibles/);
    expect((await replies("542", "54")).message).toMatch(/: 5, 4 ★\. Les avis 1 et 2 ★, sensibles/);
    expect(await active()).toBe("54");
  });

  it("une page ouverte avant ne rallume jamais une note coupée par une autre personne", async () => {
    await replies("54", "4"); // une première personne coupe le 5 ★
    const r = await replies("54", "543"); // la seconde avait encore l'ancienne page et ajoute le 3 ★
    expect(r.message).toMatch(/: 4, 3 ★/);
    expect(await active()).toBe("43");
    // Sans toucher aux cases : rien ne change.
    await replies("54", "54");
    expect(await active()).toBe("43");
  });

  it("en pause : seule la note cochée reprend, jamais les autres sans un geste", async () => {
    const pause = () => db.update(A).set({ pausedReason: "Droits retirés." }).where(eq(A.establishmentId, est));
    await pause();
    // Page ouverte avant la pause, cases intactes : la pause reste.
    await replies("43", "43");
    expect((await getAutopublish(ctx, est)).pausedReason).toBe("Droits retirés.");
    await replies("", "4");
    expect((await getAutopublish(ctx, est)).pausedReason).toBeNull();
    expect(await active()).toBe("4");
  });
});

describe("page Connexions", () => {
  /** États donnés aux lignes de la liste, lus dans l'arbre rendu par la page. */
  const states = async () => {
    const found: Record<string, string> = {};
    const walk = (n: unknown): void => {
      if (Array.isArray(n)) return n.forEach(walk);
      const el = n as {
        type?: unknown;
        props?: { title?: string; state?: { label: string }; children?: unknown };
      } | null;
      const props = el?.props;
      if (!props) return;
      // Un morceau de la page sorti dans sa propre fonction : son contenu est lu aussi.
      if (typeof el.type === "function" && !props.children && !props.state) {
        let rendu: unknown = null;
        try {
          rendu = (el.type as (p: unknown) => unknown)(props);
        } catch {
          // Composant à état, sans rendu hors du navigateur : rien à lire dedans.
        }
        return walk(rendu);
      }
      if (props.title && props.state) found[props.title] = props.state.label;
      walk(props.children);
    };
    walk(await ConnectionsPage({ searchParams: Promise.resolve({}) }));
    return found;
  };
  const google = async () => Object.entries(await states()).find(([k]) => k.startsWith("Google"))?.[1];

  it("une fiche que Google refuse de lire est « En erreur », pas « Connecté »", async () => {
    expect(await google()).toBe("Connecté");
    const set = (lastError: string | null) => db.update(IC).set({ lastError }).where(eq(IC.establishmentId, est));
    await set("Google refuse la lecture de cette fiche.");
    expect(await google()).toBe("En erreur");
    await set(null);
  });
});

describe("rythme des actualités", () => {
  const settingsForm = (o: Record<string, string | string[]>, seen: Record<string, string>) =>
    saveGooglePostSettingsAction(IDLE, form({ establishmentId: est, ...o, [CHAMPS_LUS]: champsLus(seen) }));

  it("deux personnes : chacune garde ce que l'autre a changé", async () => {
    await saveGooglePostSettings(ctx, est, SETTINGS, T);
    const shown = {
      enabled: "on",
      scheduleMode: "weekdays",
      jours: "3",
      perWeek: "2",
      postTime: "10:00",
      leadHours: "48",
      srcHours: "on",
      srcBestSellers: "",
      srcSeasonal: "on",
      srcReviews: "on",
      srcPhotos: "on",
      reviewMinRating: "5",
      defaultCtaType: "BOOK",
      defaultCtaUrl: link(OLD),
      language: "fr",
    };
    const { jours, srcBestSellers: _none, ...rest } = shown;
    const sent = { ...rest, weekdays: [jours] };
    // La première coupe la préparation et ajoute le vendredi ; la seconde, page déjà ouverte, change l'heure.
    const { enabled: _off, ...stopped } = sent;
    expect((await settingsForm({ ...stopped, weekdays: ["3", "5"] }, shown)).status).toBe("success");
    expect((await settingsForm({ ...sent, postTime: "11:30" }, shown)).status).toBe("success");
    expect(await getGooglePostSettings(ctx, est)).toMatchObject({
      enabled: false,
      weekdays: [3, 5],
      postTime: "11:30",
    });
  });

  it("lien de réservation renouvelé : l'actualité part avec le nouveau, un autre lien ne bouge pas", async () => {
    const sent: (string | undefined)[] = [];
    const fake: GoogleFetcher = async (url, init) => {
      const body = init.body ? (JSON.parse(init.body) as { summary: string; callToAction?: { url?: string } }) : null;
      if (init.method === "POST") sent.push(body?.callToAction?.url);
      return {
        status: 200,
        headers: { get: () => null },
        text: async () =>
          JSON.stringify({ name: `accounts/1/locations/10/localPosts/p${sent.length}`, state: "LIVE", ...body }),
      };
    };
    const post = (summary: string, ctaUrl: string, at: string) =>
      createGooglePost(ctx, est, { topicType: "STANDARD", summary, ctaType: "BOOK", ctaUrl, scheduledFor: at }, T);
    const id = await post("Réservez votre table de Noël.", link(OLD), "2026-12-01T10:00");
    await post("Notre carte est en ligne.", "https://zinc.example/carte", "2026-12-01T10:05");
    await db.update(RS).set({ onlineToken: NEW }).where(eq(RS.establishmentId, est));
    expect((await getGooglePostSettings(ctx, est)).defaultCtaUrl).toBe(link(NEW));
    const r = await publishDueGooglePosts(new Date("2026-12-01T09:30:00Z"), null, db, fake);
    expect(r.published).toBe(2);
    expect(sent).toEqual([link(NEW), "https://zinc.example/carte"]);
    const [p] = await db.select().from(schema.googlePosts).where(eq(schema.googlePosts.id, id));
    expect(p!.ctaUrl).toBe(link(NEW));
  });

  it("publication en pause puis désactivée : la pause disparaît", async () => {
    await setGooglePostAutopublish(ctx, est, true, "PUBLIER AUTOMATIQUEMENT", T);
    await db.update(S).set({ pausedReason: "Droits retirés." }).where(eq(S.establishmentId, est));
    await setGooglePostAutopublish(ctx, est, false, null, T);
    expect(await getGooglePostSettings(ctx, est)).toMatchObject({ autopublish: false, pausedReason: null });
  });

  it("accès refusé par Google : la vraie raison, pas « compte non relié »", async () => {
    await db
      .update(IC)
      .set({ status: "error", lastError: "Google a retiré l'accès." })
      .where(and(eq(IC.organizationId, ctx.organizationId), eq(IC.provider, GOOGLE_ACCOUNT_PROVIDER)));
    expect((await getGooglePostSettings(ctx, est)).readiness).toMatchObject({
      ready: false,
      code: "error",
      text: "Google a retiré l'accès.",
    });
  });

  it("lien « Réserver » proposé seulement s'il mène quelque part : page ALTAIR vivante ou plateforme choisie (C21-131)", async () => {
    const proposed = async () => (await getGooglePostSettings(ctx, est)).bookingUrl;
    await db
      .update(RS)
      .set({ onlineToken: NEW, onlineEnabled: true, onlineBy: ctx.userId })
      .where(eq(RS.establishmentId, est));
    expect(await proposed()).toBe(link(NEW));
    // Personne pour tenir la page : coupée, donc rien à proposer.
    await db.update(RS).set({ onlineBy: null }).where(eq(RS.establishmentId, est));
    expect(await proposed()).toBeNull();
    await db.insert(schema.bookingChannels).values({
      establishmentId: est,
      organizationId: ctx.organizationId,
      googleTarget: "thefork",
      theforkUrl: "https://www.thefork.fr/restaurant/fictif",
    });
    expect(await proposed()).toBe(link(NEW));
  });
});

describe("préparation automatique qui ne donne rien (tour 166)", () => {
  const NONE = { srcHours: false, srcBestSellers: false, srcSeasonal: false, srcReviews: false, srcPhotos: false };

  it("activée sans aucune source : refusée, au lieu de « enregistré » suivi de rien", async () => {
    const t = await makeTenant("Sans source", "owner", ["marketing"]);
    const c = await createCompany(t.ctx, { legalName: "Sans source SAS" });
    const e = (await createEstablishment(t.ctx, { companyId: c.id, name: "Sans source" })).id;
    const put = (o: object) =>
      saveGooglePostSettings(t.ctx, e, { ...SETTINGS, defaultCtaType: null, defaultCtaUrl: null, ...o }, T);
    await expect(put(NONE)).rejects.toThrow(/au moins une source/);
    // Préparation coupée : les sources peuvent rester vides.
    await put({ ...NONE, enabled: false });

    // Une source cochée sans donnée : le jour resté vide est nommé.
    await put({ ...NONE, srcPhotos: true });
    const day = () => googlePostNothingToTell(t.ctx, e, T);
    expect(await day()).toEqual({ enabled: true, day: null }); // pas encore préparé
    expect(await generateGooglePostDrafts(T)).toBe(0);
    expect(await day()).toEqual({ enabled: true, day: "2026-12-02" });
    expect((await getGooglePostSettings(t.ctx, e, db, T)).nothingFor).toBe("2026-12-02");
    // Une actualité écrite à la main occupe le jour.
    await createGooglePost(
      t.ctx,
      e,
      { topicType: "STANDARD", summary: "Bienvenue chez nous", scheduledFor: "2026-12-02T10:00" },
      T,
    );
    expect(await day()).toEqual({ enabled: true, day: null });
    const other = await makeTenant("Autre");
    await expect(googlePostNothingToTell(other.ctx, e, T)).rejects.toThrow();
  });
});

describe("réponse retenue pour toute l'organisation (tour 169)", () => {
  it("arrêt d'urgence ou connexion coupée : dit à la place de « dans la minute », et dans Aujourd'hui", async () => {
    const V = schema.reviews,
      P = schema.reviewPublications,
      ST = schema.automationSettings;
    const [v] = await db
      .insert(V)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: est,
        source: "google",
        createdBy: ctx.userId,
        reviewedOn: "2026-12-01",
        rating: 5,
        fingerprint: "google:retenue",
        externalId: "retenue",
        externalName: "accounts/1/locations/10/reviews/retenue",
      })
      .returning({ id: V.id });
    await db.insert(P).values({
      organizationId: ctx.organizationId,
      establishmentId: est,
      reviewId: v!.id,
      rating: 5,
      text: "Merci beaucoup !",
      status: "scheduled",
      scheduledFor: new Date(Date.now() + 3_600_000),
      nextAttemptAt: new Date(Date.now() + 3_600_000),
    });
    const advance = async () => (await publishNowAction(IDLE, form({ id: v!.id }))).message;
    const today = async () => (await marketingToday(ctx, est, "2026-12-01")).alerts.map((a) => a.text).join(" | ");
    const google = (status: "connected" | "error") =>
      db
        .update(IC)
        .set({ status })
        .where(and(eq(IC.organizationId, ctx.organizationId), eq(IC.provider, GOOGLE_ACCOUNT_PROVIDER)));
    await google("connected");
    expect(await replyHold(ctx)).toBeNull();
    expect(await advance()).toMatch(/dans la minute/);
    expect(await today()).not.toMatch(/Arrêt d'urgence/);

    const stop = (paused: boolean) =>
      db
        .insert(ST)
        .values({ organizationId: ctx.organizationId, paused })
        .onConflictDoUpdate({ target: ST.organizationId, set: { paused } });
    // Les actualités disent la même vérité : « prévue dans 15 minutes » seulement quand rien ne la retient.
    const jour = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const actu = await createGooglePost(ctx, est, {
      topicType: "STANDARD",
      summary: "Terrasse ouverte",
      scheduledFor: `${jour}T12:00`,
    });
    const publier = async () => (await publishGooglePostNowAction(IDLE, form({ id: actu }))).message;
    expect(await publier()).toMatch(/^Publication prévue : dans 15 minutes/);
    await stop(true);
    expect(await publier()).toMatch(/^Publication prévue, en attente\. Arrêt d'urgence/);
    // Heure passée depuis deux heures : Aujourd'hui dit qu'elle attend et pourquoi ; ni la nuit, ni si rien ne la retient.
    const midi = new Date("2026-12-22T11:00:00Z");
    const heure = new Date("2026-12-22T09:00:00Z");
    const G = schema.googlePosts;
    await db.update(G).set({ scheduledFor: heure, nextAttemptAt: heure }).where(eq(G.id, actu));
    const attente = async (at: Date) =>
      (await marketingToday(ctx, est, "2026-12-22", at)).alerts.find((a) => /en attente d'envoi/.test(a.text));
    expect(await attente(midi)).toMatchObject({
      text: expect.stringMatching(/^1 actualité Google .*abandonnée 24 h après.*Arrêt d'urgence/),
      href: `/reputation/actualites/${actu}`,
    });
    expect(await attente(new Date("2026-12-22T09:10:00Z"))).toBeUndefined();
    expect(await attente(new Date("2026-12-22T22:30:00Z"))).toBeUndefined();
    await stop(false);
    expect(await attente(midi)).toBeUndefined();
    await stop(true);
    expect(await advance()).toMatch(/^Réponse enregistrée\. Arrêt d'urgence/);
    expect(await today()).toMatch(/Arrêt d'urgence actif/);
    await stop(false);

    await google("error");
    expect(await advance()).toMatch(/^Réponse enregistrée\. Connexion Google coupée/);
    await google("connected");
    const other = await makeTenant("Jamais relié");
    expect(await replyHold(other.ctx)).toBeNull();
  });
});
