/** Publication corrigée ou validée après son heure : ALTAIR dit qu'elle part tout de suite (C04-375, C04-379), la campagne de nuit est refusée (C04-378). */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { GOOGLE_ACCOUNT_PROVIDER, sealGoogleTokens } from "@/lib/services/account/google-account";
import { createGooglePost } from "@/lib/services/marketing/google-posts";
import { createGroupCampaign } from "@/lib/services/marketing/group-campaigns";
import { parisDay } from "@/lib/social/rules";
import { makeTenant, resetTestDatabase } from "./helpers";

process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client.apps.googleusercontent.com";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-client-secret";
process.env.APP_URL = "https://altair.test";

let ctx: AccessContext;
vi.mock("next/cache", () => ({ revalidatePath: () => undefined, refresh: () => undefined }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock("@/lib/auth/session", () => ({
  requirePage: async () => ({ ctx, user: { id: ctx.userId }, org: { id: ctx.organizationId, packs: ["marketing"] } }),
}));
vi.mock("@/lib/services/marketing/social-connexion", async (load) => ({
  ...(await load<typeof import("@/lib/services/marketing/social-connexion")>()),
  getMetaStatus: async () => ({ state: "connected" }),
}));
const { approveGooglePostAction, updateGooglePostAction } = await import("@/app/(app)/reputation/actualites-actions");
const { updatePostAction } = await import("@/app/(app)/reseaux-sociaux/actions");

const IDLE = { status: "idle" as const, message: "" };
const G = schema.googlePosts,
  P = schema.socialPosts;
const HEURE = 3_600_000;
/** Champ « date et heure », à l'heure de Paris. */
const champ = (d: Date) =>
  `${parisDay(d)}T${d.toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" })}`;
const minute = (d: Date) => new Date(Math.floor(d.getTime() / 60_000) * 60_000);
const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.append(k, v);
  return f;
};
let est: string;

beforeAll(async () => {
  await resetTestDatabase();
  const t = await makeTenant("heure-passee", "owner", ["marketing"]);
  ctx = t.ctx;
  const co = await createCompany(ctx, { legalName: "Heure passée SAS" });
  est = (await createEstablishment(ctx, { companyId: co.id, name: "Le Comptoir" })).id;
  // Fiche Google reliée : sans elle, l'écran dit pourquoi l'actualité attend, pas quand elle part.
  await db.insert(schema.integrationConnections).values([
    {
      organizationId: ctx.organizationId,
      establishmentId: null,
      provider: GOOGLE_ACCOUNT_PROVIDER,
      status: "connected",
      secretEnc: sealGoogleTokens({ accessToken: "jeton", refreshToken: "1//test", expiresAt: "2030-01-01T00:00:00Z" }),
      publicConfig: { connectedBy: t.userId, businessProfile: true, scopes: [] },
    },
    {
      organizationId: ctx.organizationId,
      establishmentId: est,
      provider: "google_business",
      status: "connected",
      publicConfig: { accountName: "accounts/1", locationName: "accounts/1/locations/10", title: "Le Comptoir" },
    },
  ]);
});
afterAll(() => pool.end());

const passee = minute(new Date(Date.now() - 2 * HEURE)),
  demain = `${parisDay(new Date(Date.now() + 26 * HEURE))}T10:00`;

describe("heure passée", () => {
  it("actualité Google : validée ou corrigée en retard, elle annonce son départ immédiat", async () => {
    const id = await createGooglePost(ctx, est, {
      topicType: "STANDARD",
      summary: "La terrasse est ouverte.",
      scheduledFor: demain,
    });
    const remise = (status: string, scheduledFor: Date) =>
      db.update(G).set({ status, scheduledFor, approvedBy: null, approvedAt: null }).where(eq(G.id, id));
    await remise("brouillon", new Date(Date.now() + 24 * HEURE));
    expect((await approveGooglePostAction(IDLE, form({ id }))).message).toMatch(/partira à son heure/);
    await remise("brouillon", passee);
    expect((await approveGooglePostAction(IDLE, form({ id }))).message).toMatch(/heure est passée.*entre 8 h et 22 h/);
    await remise("echec", passee);
    const saisie = { id, topicType: "STANDARD", summary: "La terrasse est chauffée." };
    expect((await updateGooglePostAction(IDLE, form({ ...saisie, scheduledFor: champ(passee) }))).message).toMatch(
      /^Actualité modifiée : son heure est passée/,
    );
    expect((await updateGooglePostAction(IDLE, form({ ...saisie, scheduledFor: demain }))).message).toBe(
      "Actualité modifiée.",
    );
    // Compte coupé : plus de départ promis.
    const IC = schema.integrationConnections;
    const compte = (status: "connected" | "error") =>
      db.update(IC).set({ status }).where(eq(IC.provider, GOOGLE_ACCOUNT_PROVIDER));
    await compte("error");
    await remise("brouillon", passee);
    expect((await approveGooglePostAction(IDLE, form({ id }))).message).toMatch(/^Actualité validée, en attente\. /);
    await compte("connected");
  });

  it("Instagram et Facebook : une publication en échec corrigée annonce son départ immédiat", async () => {
    const [p] = await db
      .insert(P)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: est,
        source: "manuel",
        kind: "post",
        networks: ["facebook"],
        caption: "Un texte.",
        scheduledAt: passee,
        status: "echec",
        publicToken: "jeton-heure-passee",
      })
      .returning({ id: P.id });
    const saisie = { id: p!.id, networks: "facebook", caption: "Texte corrigé." };
    expect((await updatePostAction(IDLE, form({ ...saisie, scheduledAt: champ(passee) }))).message).toMatch(
      /^Publication modifiée : son heure est passée/,
    );
    expect((await updatePostAction(IDLE, form({ ...saisie, scheduledAt: demain }))).message).toBe(
      "Publication modifiée.",
    );
  });

  it("campagne du groupe : une actualité Google n'est pas prévue la nuit", async () => {
    await expect(
      createGroupCampaign(ctx, {
        title: "Nouvel An",
        googleText: "Réveillon ce soir.",
        scheduledAt: demain.replace("10:00", "22:30"),
        sites: [{ establishmentId: est }],
      }),
    ).rejects.toThrow(/entre 8 h et 22 h/);
  });
});
