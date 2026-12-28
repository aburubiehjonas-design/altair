/** C04-365 à C04-367 : ce que l'équipe a publié elle-même n'est ni reproposé ni republié tout seul. Aucun appel à un réseau. */
import { createHash } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createCanvas } from "@napi-rs/canvas";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment, updateEstablishment } from "@/lib/services/account/structure";
import { generateGooglePostDrafts } from "@/lib/services/marketing/google-posts-brouillons";
import { saveGooglePostSettings } from "@/lib/services/marketing/google-posts-reglages";
import { generateAutoPosts, saveSocialAuto } from "@/lib/services/marketing/social-auto";
import { citeAncienNom, NAME_CHANGED, noLongerTrue } from "@/lib/services/marketing/post-facts";
import { approvePost, listPosts } from "@/lib/services/marketing/social";
import { saveMetaConnection } from "@/lib/services/marketing/social-connexion";
import { runSocialPublisher } from "@/lib/services/marketing/social-envoi";
import { marketingToday } from "@/lib/services/marketing/today";
import type { MetaFetcher } from "@/lib/social/meta";
import { ALREADY_TOLD } from "@/lib/social/deja-dit";
import { parisDay } from "@/lib/social/rules";
import { CLOSED_THAT_DAY, postWarningsUnchecked, socialInsights } from "@/lib/services/marketing/social-insights";
import { linkXhsAccount, saveXhsSettings } from "@/lib/services/marketing/xiaohongshu";
import { listXhsPosts } from "@/lib/services/marketing/xiaohongshu-publications";
import { prepareXhsPosts, runXhsReminders } from "@/lib/services/marketing/xiaohongshu-auto";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2027-02-09T08:00:00Z"); // mardi, 9 h à Paris, cinq jours avant la Saint-Valentin
const P = schema.socialPosts,
  G = schema.googlePosts;
const REVIEW = "Une très belle adresse, accueil chaleureux et assiettes généreuses du début à la fin.";
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
let n = 0;

const photo = async (title: string) => {
  const canvas = createCanvas(640, 480);
  canvas.getContext("2d").fillRect(title.length, 0, 50, 50);
  const data = Buffer.from(await canvas.encode("jpeg"));
  await db.insert(schema.mediaAssets).values({
    organizationId: A.org.id,
    establishmentId: est,
    title,
    source: "upload",
    mime: "image/jpeg",
    data,
    size: data.length,
    sha256: createHash("sha256").update(title).digest("hex"),
    createdAt: new Date(NOW.getTime() - 86_400_000 + ++n * 1000),
  });
};
const byHand = async (caption: string, o: Partial<typeof P.$inferInsert> = {}) =>
  (
    await db
      .insert(P)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        source: "manuel",
        networks: ["instagram"],
        caption,
        scheduledAt: new Date("2027-02-08T11:00:00Z"),
        status: "publie",
        publicToken: `jeton-fictif-${++n}`,
        ...o,
      })
      .returning({ id: P.id })
  )[0]!.id;
const auto = (o: Record<string, boolean>) =>
  saveSocialAuto(
    A.ctx,
    est,
    {
      enabled: true,
      networks: ["instagram"],
      mode: "weekdays",
      weekdays: [3],
      perWeek: 1,
      time: "12:00",
      srcPhotos: false,
      srcClosures: false,
      srcBestSellers: false,
      srcSeasonal: false,
      srcReviews: false,
      requireApproval: true,
      ...o,
    },
    NOW,
  );
const prepared = async () => {
  await generateAutoPosts(NOW);
  return (await db.select().from(P).where(eq(P.establishmentId, est))).filter((p) => p.source !== "manuel");
};
const ideas = async () => (await socialInsights(A.ctx, est, NOW)).ideas;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Sujets", "owner", ["marketing"]);
  const c = await createCompany(A.ctx, { legalName: "Fictif SAS" });
  est = (await createEstablishment(A.ctx, { companyId: c.id, name: "Le Fictif" })).id;
  await photo("Crème brûlée");
  await photo("Soupe à l'oignon");
  await db.insert(schema.reviews).values({
    organizationId: A.org.id,
    establishmentId: est,
    source: "google",
    reviewedOn: "2027-02-05",
    rating: 5,
    author: "Client Fictif",
    text: REVIEW,
    fingerprint: "avis-fictif",
    createdBy: A.userId,
  });
});
beforeEach(async () => {
  await db.delete(P);
  await db.delete(G);
});

describe("Instagram et Facebook", () => {
  it("la Saint-Valentin annoncée à la main ne repart pas toute seule", async () => {
    await auto({ srcSeasonal: true });
    expect(await prepared()).toMatchObject([{ source: "saison" }]);
    await db.delete(P);
    await byHand("Menu de la St-Valentin : réservez !");
    expect(await prepared()).toEqual([]);
    // Écartée ou en échec : elle n'a rien annoncé.
    await db.update(P).set({ status: "echec" });
    expect(await prepared()).toMatchObject([{ source: "saison" }]);
  });

  it("en échec ou retirée partout, elle ne prend pas la place du jour (C04-388)", async () => {
    await auto({ srcSeasonal: true });
    const that = { scheduledAt: new Date("2027-02-10T17:00:00Z") };
    const first = await byHand("Plat du jour", that);
    const second = await byHand("Dessert du jour", that);
    expect(await prepared()).toEqual([]);
    await db.update(P).set({ status: "echec" }).where(eq(P.id, first));
    expect(await prepared()).toHaveLength(1);
    await db.delete(P).where(eq(P.source, "saison"));
    await db.update(P).set({ status: "publie" }).where(eq(P.id, first));
    expect(await prepared()).toEqual([]);
    await db
      .update(P)
      .set({ external: { instagram: { id: "1", retiree: "2027-02-09T07:00:00Z" } } })
      .where(eq(P.id, second));
    expect(await prepared()).toHaveLength(1);
  });

  it("retirée partout, elle n'annonce plus rien ; encore visible sur un réseau, si (C04-383)", async () => {
    await auto({ srcSeasonal: true });
    const at = "2027-02-08T12:00:00Z";
    await byHand("Menu de la St-Valentin : réservez !", {
      networks: ["instagram", "facebook"],
      external: { instagram: { id: "1" }, facebook: { id: "2", retiree: at } },
    });
    expect(await prepared()).toEqual([]);
    await db.update(P).set({ external: { instagram: { id: "1", retiree: at }, facebook: { id: "2", retiree: at } } });
    expect(await prepared()).toMatchObject([{ source: "saison" }]);
    await db.delete(P);
    await auto({ srcReviews: true });
    await byHand(`« ${REVIEW} »`, { external: { instagram: { id: "1", retiree: at } } });
    expect((await ideas()).some((i) => i.key === "avis")).toBe(true);
  });

  it("le même avis ne repart pas, l'idée non plus", async () => {
    await auto({ srcReviews: true });
    expect((await ideas()).find((i) => i.key === "avis")?.caption).toContain("belle adresse");
    await byHand(`« ${REVIEW} »\nMerci !`);
    expect(await prepared()).toEqual([]);
    expect((await ideas()).some((i) => i.key === "avis")).toBe(false);
  });

  it("le plat publié hier laisse la place à la photo suivante ; seul plat en photo, il reste proposé", async () => {
    await auto({ srcPhotos: true });
    expect((await prepared())[0]!.caption).toContain("Crème brûlée");
    await db.delete(P);
    await byHand("Notre crème brulée, préparée chaque matin.");
    expect((await prepared())[0]!.caption).toContain("Soupe à l'oignon");
    await db.delete(P);
    await byHand("Crème brûlée ou soupe à l'oignon ?");
    expect((await prepared())[0]!.caption).toContain("Crème brûlée");
  });

  it("une publication en échec ne compte pas comme « déjà publié » (C04-367)", async () => {
    const [m] = await db.select({ id: schema.mediaAssets.id }).from(schema.mediaAssets).limit(1);
    const at = new Date(Date.now() + 3 * 86_400_000);
    const failed = await byHand("Essai", { mediaIds: [m!.id], status: "echec", scheduledAt: at });
    const id = await byHand("Nouvel essai", { mediaIds: [m!.id], status: "planifie", scheduledAt: at });
    const warned = async () =>
      (await postWarningsUnchecked(A.org.id, [{ id, establishmentId: est, day: at.toISOString().slice(0, 10) }])).get(
        id,
      );
    expect(await warned()).toBeUndefined();
    await db.update(P).set({ status: "planifie" }).where(eq(P.id, failed));
    expect((await warned())?.[0]).toMatch(/Même sujet/);
  });
});

describe("entre la préparation et l'envoi (C04-369, C04-370)", () => {
  const X = schema.reservationExceptions;
  const DUE = new Date("2027-02-10T11:01:00Z");
  const reply: MetaFetcher = async (url) => ({
    status: 200,
    text: async () =>
      JSON.stringify(
        url.includes("debug_token")
          ? { data: { is_valid: true } }
          : { id: "123456789", name: "Page fictive", instagram_business_account: { id: "777", username: "fictif" } },
      ),
  });

  it("la fête annoncée à la main après la préparation : la publication automatique attend un accord", async () => {
    await saveMetaConnection(A.ctx, est, "EAAB".padEnd(60, "x"), "123456789", db, reply);
    await auto({ srcSeasonal: true, requireApproval: false });
    const [p] = await prepared();
    expect(p).toMatchObject({ source: "saison", status: "planifie" });
    await byHand("Menu de la Saint-Valentin : réservez !", { scheduledAt: new Date("2027-02-09T17:00:00Z") });
    await runSocialPublisher(DUE, "https://altair.test", db, reply);
    const [held] = await db.select().from(P).where(eq(P.id, p!.id));
    expect(held).toMatchObject({ status: "a_valider", lastError: ALREADY_TOLD });
    // Dite sur « Aujourd'hui », puis levée par l'accord d'une personne (C04-374).
    const t = await marketingToday(A.ctx, est, "2027-02-10", DUE);
    expect(t.posts.find((x) => x.id === p!.id)?.toCheck).toBe(ALREADY_TOLD);
    await approvePost(A.ctx, p!.id);
    expect((await db.select().from(P).where(eq(P.id, p!.id)))[0]).toMatchObject({
      status: "planifie",
      lastError: null,
    });
  });

  it("restaurant renommé après la préparation : rien ne part sous l'ancien nom", async () => {
    await saveMetaConnection(A.ctx, est, "EAAB".padEnd(60, "x"), "123456789", db, reply);
    await auto({ srcSeasonal: true, requireApproval: false });
    const [p] = await prepared();
    expect(p!.caption).toMatch(/Fictif/);
    const renommer = (name: string) => updateEstablishment(A.ctx, est, { name, kind: "restaurant" });
    try {
      await renommer("Le Nouveau");
      await runSocialPublisher(DUE, "https://altair.test", db, reply);
      const [held] = await db.select().from(P).where(eq(P.id, p!.id));
      expect(held).toMatchObject({ status: "a_valider", lastError: NAME_CHANGED });
      // Préparée après le changement : plus rien à redire.
      await db.delete(P);
      const [neuf] = await prepared();
      expect(neuf!.caption).toMatch(/Nouveau/);
      const written = { text: neuf!.caption, at: neuf!.createdAt };
      const facts = { organizationId: A.org.id, establishmentId: est, source: "avis", sourceKey: null, mediaIds: [] };
      const rest = { day: "2027-02-10", announced: { text: "", preparedOn: "2027-02-09" } };
      expect(await noLongerTrue({ ...facts, ...rest, written }, db)).toBeNull();
    } finally {
      await renommer("Le Fictif");
    }
  });

  it("congé noté après coup : dit dans la liste et dans « Aujourd'hui », sauf si le texte l'annonce", async () => {
    const at = new Date(Date.now() + 3 * 86_400_000);
    const day = parisDay(at);
    const id = await byHand("Venez goûter notre soupe", { status: "planifie", scheduledAt: at });
    const listed = async () =>
      (await listPosts(A.ctx, [est], day, day)).find((x) => x.id === id)!.warnings.includes(CLOSED_THAT_DAY);
    expect(await listed()).toBe(false);
    await db
      .insert(X)
      .values({ organizationId: A.org.id, establishmentId: est, day, closed: true, createdBy: A.userId });
    expect(await listed()).toBe(true);
    const t = await marketingToday(A.ctx, est, parisDay(new Date()));
    expect(t.posts.find((x) => x.id === id)?.toCheck).toBe(CLOSED_THAT_DAY);
    await db.update(P).set({ caption: "Nous serons fermés ce jour-là" }).where(eq(P.id, id));
    expect(await listed()).toBe(false);
    await db.delete(X);
  });
});

describe("congés notés ailleurs que dans les réservations (C04-371)", () => {
  const H = schema.haccpDaySettings,
    X = schema.reservationExceptions;
  const note = async (closures: { from: string; to: string; label: string | null }[]) => {
    await db.delete(H);
    await db.insert(H).values({ organizationId: A.org.id, establishmentId: est, closures });
  };

  it("congés notés dans HACCP : annoncés une fois, retenus s'ils sont retirés, jamais redits une fois recopiés", async () => {
    await note([{ from: "2027-02-15", to: "2027-02-20", label: "Travaux, ne pas diffuser" }]);
    await auto({ srcClosures: true, requireApproval: false });
    const [p] = await prepared();
    expect(p).toMatchObject({ source: "fermeture", sourceKey: "2027-02-15", status: "planifie" });
    expect(p!.caption).toContain("du lundi 15 février au samedi 20 février");
    expect(p!.caption).not.toContain("Travaux");
    const check = () =>
      noLongerTrue(
        {
          organizationId: A.org.id,
          establishmentId: est,
          source: "horaires",
          sourceKey: p!.sourceKey,
          mediaIds: [],
          day: "2027-02-10",
          announced: { day: "2027-02-15", until: "2027-02-20" },
        },
        db,
      );
    expect(await check()).toBeNull();
    // Recopiés dans le calendrier des réservations : toujours la même fermeture.
    await db.insert(X).values({
      organizationId: A.org.id,
      establishmentId: est,
      day: "2027-02-15",
      closed: true,
      createdBy: A.userId,
    });
    expect(await check()).toBeNull();
    await db.delete(X);
    await note([]);
    expect(await check()).toMatch(/n'est plus dans le calendrier/);
    await db.delete(H);
  });
});

describe("Xiaohongshu", () => {
  it("une publication retirée d'Instagram ne repart pas sur Xiaohongshu (C04-368)", async () => {
    const X = schema.xiaohongshuPosts;
    await linkXhsAccount(A.ctx, {
      establishmentId: est,
      name: "巴黎小馆",
      profile: "https://www.xiaohongshu.com/user/profile/5f1234567890abcdef123456",
    });
    await saveXhsSettings(A.ctx, est, { autoInstagram: true, autoReady: true }, NOW);
    const [m] = await db.select({ id: schema.mediaAssets.id }).from(schema.mediaAssets).limit(1);
    const later = new Date(NOW.getTime() + 2 * 3_600_000);
    const online = { instagram: { id: "ig-fictif" } };
    const gone = { instagram: { id: "ig-fictif", retiree: later.toISOString() } };
    await byHand("La crème brûlée", { mediaIds: [m!.id], publishedAt: later, external: gone });
    expect(await prepareXhsPosts(later)).toBe(0);
    await db.update(P).set({ external: online });
    expect(await prepareXhsPosts(later)).toBe(1);
    // Retirée après la préparation : retenue avant la sonnerie.
    await db.update(P).set({ external: gone });
    const [x] = await db.select().from(X).where(eq(X.establishmentId, est));
    expect(x).toMatchObject({ source: "instagram", status: "prete" });
    await runXhsReminders(x!.remindAt!);
    expect((await listXhsPosts(A.ctx, est, NOW)).waiting).toMatchObject([{ id: x!.id, status: "a_valider" }]);
  });
});

describe("actualités Google", () => {
  const google = (o: Record<string, boolean>) =>
    saveGooglePostSettings(A.ctx, est, {
      enabled: true,
      scheduleMode: "weekdays",
      weekdays: [3],
      perWeek: 1,
      postTime: "10:00",
      leadHours: 48,
      srcMenu: false,
      srcEvents: false,
      srcHours: false,
      srcBestSellers: false,
      srcSeasonal: false,
      srcReviews: false,
      srcPhotos: false,
      reviewMinRating: 5,
      defaultCtaType: null,
      defaultCtaUrl: null,
      language: "fr",
      ...o,
    } as Parameters<typeof saveGooglePostSettings>[2]);
  const drafts = async () => {
    await generateGooglePostDrafts(NOW);
    return (await db.select().from(G).where(eq(G.establishmentId, est))).filter((p) => p.source !== "manuel");
  };
  const manual = (summary: string) =>
    db.insert(G).values({
      organizationId: A.org.id,
      establishmentId: est,
      source: "manuel",
      generator: "humain",
      topicType: "STANDARD",
      summary,
      publicToken: `google-fictif-${++n}`,
      scheduledFor: new Date("2027-02-08T09:00:00Z"),
      status: "publie",
    });

  it("même règle : ni la même fête, ni le même plat", async () => {
    await google({ srcSeasonal: true });
    expect(await drafts()).toMatchObject([{ source: "saison" }]);
    await db.delete(G);
    await manual("Soirée Saint-Valentin : il reste des tables. Et notre crème brûlée !");
    await db.update(schema.googlePostSettings).set({ lastGeneratedAt: null });
    expect(await drafts()).toEqual([]);
    // Retirée directement chez Google : la fête n'est plus annoncée nulle part (C04-383).
    await db.update(G).set({ googleState: "DELETED" });
    await db.update(schema.googlePostSettings).set({ lastGeneratedAt: null });
    expect(await drafts()).toMatchObject([{ source: "saison" }]);
    await db.update(G).set({ googleState: "LIVE" });
    await db.delete(G).where(eq(G.source, "saison"));
    await google({ srcPhotos: true });
    await db.update(schema.googlePostSettings).set({ lastGeneratedAt: null });
    expect((await drafts())[0]!.summary).toContain("oignon");
  });
});

it("ancien nom reconnu avec son article, jamais confondu avec le nouveau", () => {
  expect(citeAncienNom("Ce soir au Soleil !", "Le Soleil", "La Lune")).toBe(true);
  expect(citeAncienNom("Ce soir au Soleil d'Or !", "Le Soleil", "Le Soleil d'Or")).toBe(false);
  expect(citeAncienNom("Ce soir au Soleil !", "Le Soleil", "Le Soleil d'Or")).toBe(true);
  expect(citeAncienNom("Venez chez Allard Paris", "Allard Paris", "Allard")).toBe(true);
  expect(citeAncienNom("Ce soir au Soleil", "LE SOLEIL", "Le Soleil")).toBe(false);
  expect(citeAncienNom("Bonne soirée", "Le Soleil", "La Lune")).toBe(false);
});
