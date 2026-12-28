import { globSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { hasPermission, type AccessContext, type Permission } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { GOOGLE_ACCOUNT_PROVIDER, sealGoogleTokens } from "@/lib/services/account/google-account";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Tour 99 (C21-259) : toutes les actions des pages Google (avis, actualités, photos, fiche, référencement), appelées comme le
 * ferait un navigateur, par des personnes qui n'ont pas à toucher ce restaurant. Les actions sont découvertes dans les
 * fichiers : une nouvelle action est essayée sans rien ajouter ici.
 */
const h = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "altair.test" }) }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECTION ${url}`);
  },
}));
vi.mock("@/lib/auth/session", () => ({
  requirePage: async (p?: Permission) => {
    const ctx = h.ctx as AccessContext;
    if (p && !hasPermission(ctx, p)) throw new Error("REFUS");
    return { ctx };
  },
}));

const FICHIERS = [
  ...globSync("src/app/(app)/reputation/**/*actions.ts"),
  ...globSync("src/app/(app)/referencement/**/*actions.ts"),
].sort();
type Action = (...args: unknown[]) => Promise<{ status?: string; ok?: boolean; message?: string } | undefined>;
const actions: { nom: string; fn: Action }[] = [];
const TABLES = [
  "reviews",
  "review_publications",
  "review_autopublish",
  "reputation_settings",
  "google_posts",
  "google_post_settings",
  "google_listing_photos",
  "media_assets",
  "seo_profiles",
  "seo_listings",
  "integration_connections",
];

let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, autre: string, chezB: string;
let ids: string[];

/** Tout ce que la base garde du restaurant visé. */
const etat = async () => {
  const lignes: Record<string, unknown> = {};
  for (const t of TABLES)
    lignes[t] = (
      await pool.query(`SELECT to_jsonb(x) AS l FROM ${t} x WHERE establishment_id = $1 ORDER BY x::text`, [est])
    ).rows;
  return lignes;
};

const champs = (id: string, etablissement: string) => {
  const f = new FormData();
  const valeurs: Record<string, string> = {
    id,
    establishmentId: etablissement,
    from: est,
    to: etablissement === est ? A.userId : etablissement,
    fields: "description",
    mediaIds: ids[2]!,
    reply: "Merci beaucoup",
    text: "Merci beaucoup",
    note: "À rappeler",
    signature: "Intrus",
    reviewUrl: "https://g.page/r/intrus/review",
    summary: "Un texte écrit par quelqu'un d'autre.",
    topicType: "STANDARD",
    scheduledFor: "2099-03-01T12:00",
    on: "1",
    enabled: "1",
    confirmation: "PUBLIER AUTOMATIQUEMENT",
    scheduleMode: "weekdays",
    weekdays: "1",
    perWeek: "1",
    postTime: "11:00",
    leadHours: "24",
    reviewMinRating: "4",
    title: "Intrus",
    category: "FOOD_AND_DRINK",
    mode: "google",
    remove: "1",
    section: "description",
    description: "Intrus",
    directory: "google",
    status: "absent",
    keyword: "intrus",
    text_5: "Intrus",
    auto_5: "on",
  };
  for (const [k, v] of Object.entries(valeurs)) f.set(k, v);
  return f;
};

/** Réponse de l'action ; un refus de page ou une redirection est rendu comme un message. */
async function appeler(a: { nom: string; fn: Action }, id: string, etablissement: string) {
  const f = champs(id, etablissement);
  const args =
    a.nom === "saveReviewCardAction"
      ? [etablissement, { titre: "Intrus" }, {}]
      : a.nom === "searchGoogleCategoriesAction"
        ? [etablissement, "bar"]
        : a.nom === "uploadGooglePhotoAction"
          ? [f]
          : [{ status: "idle" }, f];
  return a.fn(...args).catch((e: Error) => ({ status: "refus", ok: false, message: e.message }));
}

beforeAll(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  await resetTestDatabase();
  A = await makeTenant("DroitsGoogleA", "owner", ["marketing"]);
  B = await makeTenant("DroitsGoogleB", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Droits SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Premier" })).id;
  autre = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Second" })).id;
  const coB = await createCompany(B.ctx, { legalName: "Voisin SAS" });
  chezB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Le Voisin" })).id;
  const cle = { organizationId: A.org.id, establishmentId: est };
  await db.insert(schema.integrationConnections).values([
    {
      organizationId: A.org.id,
      provider: GOOGLE_ACCOUNT_PROVIDER,
      status: "connected",
      secretEnc: sealGoogleTokens({ accessToken: "a", refreshToken: "r", expiresAt: "2099-01-01T00:00:00Z" }),
      publicConfig: { connectedBy: A.userId },
    },
    {
      ...cle,
      provider: "google_business",
      status: "connected",
      publicConfig: { accountName: "accounts/1", locationName: "accounts/1/locations/10", title: "Le Premier" },
    },
  ]);
  const plusTard = new Date("2099-01-01T10:00:00Z");
  const [avis] = await db
    .insert(schema.reviews)
    .values({
      ...cle,
      source: "google",
      reviewedOn: "2026-12-20",
      rating: 4,
      text: "Très bon",
      fingerprint: "x",
      createdBy: A.userId,
    })
    .returning();
  await db.insert(schema.reviewPublications).values({
    ...cle,
    reviewId: avis!.id,
    rating: 4,
    text: "Merci",
    status: "scheduled",
    scheduledFor: plusTard,
    nextAttemptAt: plusTard,
  });
  const [post] = await db
    .insert(schema.googlePosts)
    .values({
      ...cle,
      source: "photo",
      generator: "modele",
      summary: "Bonjour, venez goûter notre plat du jour.",
      publicToken: "jeton-droits",
      scheduledFor: plusTard,
      status: "brouillon",
    })
    .returning();
  const data = readFileSync("public/brand/altair-logo-email.png");
  const [photo] = await db
    .insert(schema.mediaAssets)
    .values({ ...cle, title: "Plat", mime: "image/png", data, size: data.length, sha256: "a" })
    .returning();
  await db.insert(schema.seoProfiles).values({ ...cle, description: "Bistrot de quartier" });
  ids = [avis!.id, post!.id, photo!.id];
  for (const f of FICHIERS) {
    const mod = (await import(`../../${f}`)) as Record<string, Action>;
    for (const [nom, fn] of Object.entries(mod)) if (nom.endsWith("Action")) actions.push({ nom, fn });
  }
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});

describe("C21-259 : actions Google et droits de chacun", () => {
  it("trouve les actions des pages Google", () => {
    expect(FICHIERS.length).toBeGreaterThanOrEqual(8);
    expect(actions.length).toBeGreaterThanOrEqual(43);
  });

  it.each([
    ["une autre société", () => B.ctx, () => chezB],
    [
      "le responsable d'un autre restaurant",
      () => ({ ...A.ctx, role: "manager", establishmentIds: [autre] }),
      () => autre,
    ],
    ["une personne en lecture seule", () => ({ ...A.ctx, role: "viewer" }), () => est],
  ] as [string, () => AccessContext, () => string][])("%s ne change rien à ce restaurant", async (_q, ctx, sien) => {
    h.ctx = ctx();
    const avant = await etat();
    const reussites: string[] = [];
    // Le restaurant visé, puis le sien avec l'avis, l'actualité ou la photo de l'autre.
    for (const etablissement of new Set([est, sien()]))
      for (const a of actions)
        for (const id of ids) {
          const r = await appeler(a, id, etablissement);
          if (etablissement === est && (r?.status === "success" || r?.ok)) reussites.push(a.nom);
          expect(r?.message ?? "", a.nom).not.toMatch(/technique/i);
        }
    expect(reussites).toEqual([]);
    expect(await etat()).toEqual(avant);
  });

  it("le responsable de ce restaurant, lui, peut agir (contre-épreuve)", async () => {
    h.ctx = { ...A.ctx, role: "manager", establishmentIds: [est] };
    const note = actions.find((a) => a.nom === "noteAction")!;
    expect(await appeler(note, ids[0]!, est)).toMatchObject({ status: "success" });
    const annuler = actions.find((a) => a.nom === "cancelGooglePostAction")!;
    expect(await appeler(annuler, ids[1]!, est)).toMatchObject({ status: "success" });
  });
});
