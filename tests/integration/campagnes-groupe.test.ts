/**
 * Campagnes de groupe (v0.638, audit Marketing lot 5, MKX-18) : une publication « à valider » par établissement,
 * adaptée ({etablissement}, {ville}), rien sans fiche ou réseau reliés, validation sur place, budget prévu consolidé,
 * droits et isolation. Ni Google ni Meta ne sont appelés : rien n'est publié dans ce test.
 */
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCanvas } from "@napi-rs/canvas";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { approveGooglePost } from "@/lib/services/marketing/google-posts";
import { uploadMedia } from "@/lib/services/marketing/media";
import { cancelPost } from "@/lib/services/marketing/social";
import {
  createGroupCampaign,
  listGroupCampaigns,
  sharedCampaignPhotos,
} from "@/lib/services/marketing/group-campaigns";
import { createUser } from "@/lib/services/core/auth";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-19T09:00:00Z");
const AT = "2026-12-20T11:30";
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let lyon: string, paris: string, sansVille: string, photo: string, localPhoto: string;
const IC = schema.integrationConnections;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Groupe", "owner", ["marketing"]);
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Groupe SAS" });
  lyon = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot", city: "Lyon" })).id;
  paris = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Brasserie", city: "Paris" })).id;
  sansVille = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Comptoir" })).id;
  for (const [est, loc] of [
    [lyon, "accounts/1/locations/1"],
    [paris, "accounts/1/locations/2"],
    [sansVille, "accounts/1/locations/3"],
  ] as const)
    await db.insert(IC).values({
      organizationId: A.org.id,
      establishmentId: est,
      provider: "google_business",
      status: "connected",
      publicConfig: { accountName: "accounts/1", locationName: loc, title: "Fiche" },
    });
  await db.insert(IC).values({
    organizationId: A.org.id,
    establishmentId: lyon,
    provider: "meta",
    status: "connected",
    secretEnc: "jeton-scelle-test",
    publicConfig: {},
  });
  const add = async (establishmentId: string | null, title: string) => {
    const data = Buffer.from(`jpeg-${title}`);
    const [m] = await db
      .insert(schema.mediaAssets)
      .values({
        organizationId: A.org.id,
        establishmentId,
        title,
        source: "upload",
        mime: "image/jpeg",
        data,
        size: data.length,
        sha256: createHash("sha256").update(data).digest("hex"),
      })
      .returning({ id: schema.mediaAssets.id });
    return m!.id;
  };
  // Sur place : une responsable par restaurant, chacune limitée au sien.
  for (const [who, est] of [
    ["lyon", lyon],
    ["paris", paris],
    ["sansville", sansVille],
  ] as const) {
    const userId = await createUser({
      email: `${who}@test.local`,
      displayName: who,
      password: "MotDePasseTest-123",
    });
    const [m] = await db
      .insert(schema.memberships)
      .values({ userId, organizationId: A.org.id, role: "director", allEstablishments: false })
      .returning({ id: schema.memberships.id });
    await db.insert(schema.membershipEstablishments).values({ membershipId: m!.id, establishmentId: est });
  }
  photo = await add(null, "Dessert du groupe");
  localPhoto = await add(paris, "Terrasse Paris");
});
afterAll(async () => {
  await pool.end();
});

describe("campagnes de groupe", () => {
  let id: string;
  it("refuse marqueur inconnu, sans contenu, sans photo, trop tôt, montant invalide", async () => {
    const base = { title: "Saint-Valentin", scheduledAt: AT, sites: [{ establishmentId: lyon }] };
    await expect(createGroupCampaign(A.ctx, { ...base, googleText: "Bonjour {prenom}" }, NOW)).rejects.toThrow(
      /marqueur inconnu/,
    );
    await expect(createGroupCampaign(A.ctx, base, NOW)).rejects.toThrow(/Écrivez/);
    // Collé trop long : refusé avec le compte, jamais coupé (tour 151).
    await expect(createGroupCampaign(A.ctx, { ...base, googleText: "a".repeat(1501) }, NOW)).rejects.toThrow(
      /actualité Google trop long : retirez 1 caractère /,
    );
    await expect(createGroupCampaign(A.ctx, { ...base, socialCaption: "a".repeat(2212) }, NOW)).rejects.toThrow(
      /retirez 12 caractères/,
    );
    await expect(createGroupCampaign(A.ctx, { ...base, socialCaption: "Menu" }, NOW)).rejects.toThrow(/photo/);
    await expect(
      createGroupCampaign(A.ctx, { ...base, googleText: "Menu", scheduledAt: "2026-12-19T10:05" }, NOW),
    ).rejects.toThrow(/15 minutes/);
    await expect(
      createGroupCampaign(
        A.ctx,
        { ...base, googleText: "Menu", sites: [{ establishmentId: lyon, budget: "douze" }] },
        NOW,
      ),
    ).rejects.toThrow(/montant invalide/);
    await expect(createGroupCampaign(B.ctx, { ...base, googleText: "Menu" }, NOW)).rejects.toThrow(
      PermissionDeniedError,
    );
    expect(await db.select().from(schema.groupCampaigns)).toHaveLength(0);
  });

  it("aucun établissement ne peut la recevoir : rien n'est gardé et le message dit pourquoi", async () => {
    await expect(
      createGroupCampaign(
        A.ctx,
        {
          title: "Impossible",
          googleText: "Menu à {ville}.",
          scheduledAt: AT,
          sites: [{ establishmentId: sansVille }],
        },
        NOW,
      ),
    ).rejects.toThrow(/Campagne non créée.*Ville inconnue/);
    expect(await db.select().from(schema.groupCampaigns)).toHaveLength(0);
  });

  it("crée une version à valider par établissement, et dit honnêtement ce qui manque", async () => {
    const input = {
      title: "Saint-Valentin",
      googleText: "Menu en amoureux chez {etablissement} à {ville}.",
      socialCaption: "Saint-Valentin chez {etablissement} ❤️",
      networks: ["instagram", "facebook"],
      mediaId: photo,
      scheduledAt: AT,
      sites: [
        { establishmentId: lyon, budget: "120,50" },
        { establishmentId: paris, budget: "80" },
        { establishmentId: sansVille },
      ],
    };
    const r = await createGroupCampaign(A.ctx, input, NOW);
    id = r.id;
    // Réseau coupé pendant la réponse, bouton touché de nouveau : la même campagne est rendue, rien n'est créé en double.
    expect(await createGroupCampaign(A.ctx, input, NOW)).toEqual(r);
    expect(await db.select().from(schema.groupCampaigns)).toHaveLength(1);
    expect(r.created).toBe(2);
    expect(r.notes.join("\n")).toMatch(/La Brasserie : Instagram \/ Facebook non relié/);
    expect(r.notes.join("\n")).toMatch(/Le Comptoir : Google : Ville inconnue/);
    const gp = await db.select().from(schema.googlePosts).where(eq(schema.googlePosts.source, "campagne"));
    expect(gp.map((p) => p.summary).sort()).toEqual([
      "Menu en amoureux au Bistrot à Lyon.",
      "Menu en amoureux chez La Brasserie à Paris.",
    ]);
    expect(gp.every((p) => p.status === "brouillon" && p.approvedBy === null && p.sourceKey === id)).toBe(true);
    const sp = await db.select().from(schema.socialPosts).where(eq(schema.socialPosts.source, "campagne"));
    expect(sp).toHaveLength(1);
    expect(sp[0]).toMatchObject({
      establishmentId: lyon,
      status: "a_valider",
      caption: "Saint-Valentin au Bistrot ❤️",
      mediaIds: [photo],
    });
    // Chaque équipe est prévenue de ce qui l'attend, une fois ; l'auteur et le restaurant sans version, non (C04-260).
    const N = schema.notifications;
    const told = await db
      .select({ who: schema.users.displayName, title: N.title, body: N.body, href: N.href })
      .from(N)
      .innerJoin(schema.users, eq(schema.users.id, N.userId));
    const news = (est: string) => `/reputation/actualites/${gp.find((p) => p.establishmentId === est)!.id}`;
    expect(told.map((t) => [t.who, t.href!.split("?")[0]]).sort()).toEqual(
      [
        ["lyon", news(lyon)],
        ["lyon", `/reseaux-sociaux/${sp[0]!.id}`],
        ["paris", news(paris)],
      ].sort(),
    );
    expect(told.every((t) => t.body!.includes(" · Campagne du groupe « Saint-Valentin » : relisez"))).toBe(true);
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "group_campaign.create"));
    expect(audit).toHaveLength(1);
  });

  it("validation sur place, état par établissement et budget prévu du groupe", async () => {
    const [gLyon] = await db.select().from(schema.googlePosts).where(eq(schema.googlePosts.establishmentId, lyon));
    await approveGooglePost(A.ctx, gLyon!.id, NOW);
    let [c] = await listGroupCampaigns(A.ctx);
    expect(c!.budget?.toFixed()).toBe("200.50");
    const st = Object.fromEntries(c!.sites.map((s) => [s.name, s.state]));
    // Lyon : actualité validée mais publication Instagram encore à valider → à valider.
    expect(st).toEqual({ "La Brasserie": "a_valider", "Le Bistrot": "a_valider", "Le Comptoir": "annule" });
    const [sLyon] = await db.select().from(schema.socialPosts).where(eq(schema.socialPosts.establishmentId, lyon));
    await cancelPost(A.ctx, sLyon!.id);
    [c] = await listGroupCampaigns(A.ctx);
    expect(c!.sites.find((s) => s.name === "Le Bistrot")!.state).toBe("valide");
    expect(c!.counts).toMatchObject({ aValider: 1, valide: 1, annule: 1 });
    // Heure passée sans validation : ni « refusée » ni « publiée » (C04-264). Chaque lien ouvre la bonne publication.
    const G = schema.googlePosts;
    const [gParis] = await db.select().from(G).where(eq(G.establishmentId, paris));
    await db.update(G).set({ status: "expire" }).where(eq(G.id, gParis!.id));
    [c] = await listGroupCampaigns(A.ctx);
    expect(c!.sites.find((s) => s.name === "La Brasserie")).toMatchObject({
      state: "expire",
      google: { id: gParis!.id, status: "expire" },
      social: null,
    });
    expect(c!.counts).toMatchObject({ aValider: 0, expire: 1, annule: 1 });
    // Parue, puis retirée directement chez Google ou de ses deux réseaux : plus dite « Publiée » (C04-387).
    await db.update(G).set({ status: "publie", googleState: "DELETED" }).where(eq(G.id, gParis!.id));
    await db.update(G).set({ status: "publie", googleState: "LIVE" }).where(eq(G.id, gLyon!.id));
    const at = NOW.toISOString();
    const social = (external: typeof schema.socialPosts.$inferInsert.external) =>
      db.update(schema.socialPosts).set({ status: "publie", external }).where(eq(schema.socialPosts.id, sLyon!.id));
    await social({ instagram: { id: "1", retiree: at }, facebook: { id: "2" } });
    [c] = await listGroupCampaigns(A.ctx);
    const lyonnais = () => c!.sites.find((s) => s.name === "Le Bistrot")!;
    expect(lyonnais().social?.status).toBe("publie");
    expect(c!.counts).toMatchObject({ publie: 1, retire: 1, annule: 1 });
    await social({ instagram: { id: "1", retiree: at }, facebook: { id: "2", retiree: at } });
    [c] = await listGroupCampaigns(A.ctx);
    expect(lyonnais()).toMatchObject({ state: "publie", social: { status: "retire" } });
  });

  it("un responsable d'établissement ne voit que le sien, sans budget ; isolation des organisations", async () => {
    const mgr = { ...A.ctx, role: "viewer" as const, establishmentIds: [paris] };
    const [c] = await listGroupCampaigns(mgr);
    expect(c!.sites.map((s) => s.name)).toEqual(["La Brasserie"]);
    expect(c!.budget).toBeNull();
    expect(await listGroupCampaigns(B.ctx)).toEqual([]);
    await expect(
      createGroupCampaign(mgr, { title: "x", googleText: "x", scheduledAt: AT, sites: [] }, NOW),
    ).rejects.toThrow(PermissionDeniedError);
  });

  it("seules les photos partagées par le groupe sont proposées", async () => {
    const ids = (await sharedCampaignPhotos(A.ctx)).photos.map((p) => p.id);
    expect(ids).toContain(photo);
    expect(ids).not.toContain(localPhoto);
  });

  it("une photo ajoutée depuis l'écran des campagnes sert à tous les restaurants (C04-445)", async () => {
    // Aucun écran n'ajoutait de photo commune, alors qu'une campagne Instagram / Facebook en exige une.
    const bytes = createCanvas(600, 600).toBuffer("image/jpeg");
    const { id } = await uploadMedia(A.ctx, { bytes, title: "Galette du groupe", establishmentId: "" });
    const shared = await sharedCampaignPhotos(A.ctx);
    expect(shared.photos[0]).toEqual({ id, title: "Galette du groupe" });
    expect(shared.total).toBe(shared.photos.length);
    const r = await createGroupCampaign(
      A.ctx,
      {
        title: "Galette",
        socialCaption: "La galette arrive chez {etablissement}",
        networks: ["instagram"],
        mediaId: id,
        scheduledAt: AT,
        sites: [{ establishmentId: lyon }, { establishmentId: paris }],
      },
      NOW,
    );
    const posts = await db
      .select({ mediaIds: schema.socialPosts.mediaIds })
      .from(schema.socialPosts)
      .where(eq(schema.socialPosts.sourceKey, r.id));
    expect(posts.length).toBeGreaterThan(0);
    expect(posts.every((p) => p.mediaIds[0] === id)).toBe(true);
    expect((await sharedCampaignPhotos(B.ctx)).total).toBe(0);
  });
});
