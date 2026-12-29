/**
 * Appli Marketing, tour 59 : le même geste envoyé trois fois au même instant (double appui, nouvel essai pendant un réseau
 * lent, deux téléphones). Une seule ligne, aucune erreur technique, et la réponse est celle du premier.
 */
import { createCanvas } from "@napi-rs/canvas";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/errors";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import * as gp from "@/lib/services/marketing/google-posts";
import * as xhsBase from "@/lib/services/marketing/xiaohongshu";
import * as xhsCommun from "@/lib/services/marketing/xiaohongshu-commun";
import * as xhsPublications from "@/lib/services/marketing/xiaohongshu-publications";
import * as xhsAuto from "@/lib/services/marketing/xiaohongshu-auto";
import * as so from "@/lib/services/marketing/social";
import { disconnectMeta } from "@/lib/services/marketing/social-connexion";
import * as en from "@/lib/services/marketing/social-engagement";
import * as vi from "@/lib/services/marketing/social-video";
import * as re from "@/lib/services/marketing/reputation";
import * as reReglages from "@/lib/services/marketing/reputation-reglages";
import * as reReponses from "@/lib/services/marketing/reputation-reponses";
import * as me from "@/lib/services/marketing/media";
import * as mf from "@/lib/services/marketing/marketing-files";
import * as rc from "@/lib/services/marketing/review-card";
import { tinyMp4 } from "../fixtures/mp4";
import { makeTenant, resetTestDatabase } from "./helpers";

const xhs = { ...xhsBase, ...xhsCommun, ...xhsPublications, ...xhsAuto };

const NOW = new Date();
const JOUR = `${new Date(NOW.getTime() + 3 * 86_400_000).toISOString().slice(0, 10)}T12:00`;
let ctx: AccessContext;
let lieu = "";
let photo = "";
const jpeg = (color: string) => {
  const c = createCanvas(1200, 1500);
  const g = c.getContext("2d");
  g.fillStyle = color;
  g.fillRect(0, 0, 1200, 1500);
  return new Uint8Array(c.toBuffer("image/jpeg"));
};
const compte = async (table: string) => Number((await pool.query(`select count(*) n from ${table}`)).rows[0].n);
/** Trois appels ensemble : « ok », ou le message écrit pour la personne ; une erreur technique fait échouer le test. */
const ensemble = async (g: () => Promise<unknown>) => {
  const r = await Promise.allSettled([g(), g(), g()]);
  return r.map((x) => {
    if (x.status === "fulfilled") return "ok";
    if (x.reason instanceof DomainError && !(x.reason instanceof PermissionDeniedError)) return "refus";
    return `erreur technique : ${String((x.reason as { cause?: Error }).cause ?? x.reason).slice(0, 160)}`;
  });
};
const propre = (r: string[]) => {
  expect(r.filter((x) => x.startsWith("erreur"))).toEqual([]);
  expect(r).toContain("ok");
};

beforeAll(async () => {
  await resetTestDatabase();
  const A = await makeTenant("Société A");
  ctx = A.ctx;
  const co = await createCompany(ctx, { legalName: "Avis SAS" });
  lieu = (await createEstablishment(ctx, { companyId: co.id, name: "Bistrot" })).id;
  photo = (await me.uploadMedia(ctx, { bytes: jpeg("#a33"), title: "Salle" })).id;
});
afterAll(() => pool.end());

describe("créer trois fois au même instant", () => {
  const cas: Record<string, [string, () => Promise<unknown>]> = {
    "une photo": ["media_assets", () => me.uploadMedia(ctx, { bytes: jpeg("#3a3"), title: "Plat" })],
    "un fichier": [
      "marketing_files",
      () =>
        mf.addMarketingFile(ctx, { establishmentId: lieu, kind: "menu", fileName: "logo.jpg", bytes: jpeg("#33a") }),
    ],
    "une actualité Google": [
      "google_posts",
      () =>
        gp.createGooglePost(
          ctx,
          lieu,
          { topicType: "STANDARD", summary: "Nouveau plat.", scheduledFor: JOUR } as never,
          NOW,
        ),
    ],
    "une publication": [
      "social_posts",
      () =>
        so.schedulePhotoPost(
          ctx,
          {
            establishmentId: lieu,
            mediaIds: [photo],
            kind: "post",
            networks: ["facebook"],
            caption: "Le plat du jour",
            scheduledAt: JOUR,
          } as never,
          NOW,
        ),
    ],
    "une publication Xiaohongshu": [
      "xiaohongshu_posts",
      () =>
        xhs.saveXhsPost(
          ctx,
          {
            establishmentId: lieu,
            kind: "ambiance",
            label: "Le restaurant",
            title: "巴黎餐厅",
            body: "在巴黎找地方吃饭吗？",
            french: "",
            hashtags: [],
            mediaIds: [photo],
            day: JOUR.slice(0, 10),
            time: "12:00",
          },
          NOW,
        ),
    ],
    "un avis": [
      "reviews",
      () =>
        re.addReview(
          ctx,
          {
            establishmentId: lieu,
            source: "google",
            rating: 2,
            author: "Client",
            text: "Trop long.",
            reviewedOn: "2026-12-01",
          } as never,
          NOW.toISOString().slice(0, 10),
        ),
    ],
    "le compte Xiaohongshu": [
      "xiaohongshu_profiles",
      () =>
        xhs.linkXhsAccount(ctx, {
          establishmentId: lieu,
          name: "Bistrot",
          profile: "https://www.xiaohongshu.com/user/profile/5f00abcd",
        }),
    ],
  };
  it.each(Object.entries(cas))("%s", async (_n, [table, g]) => {
    const avant = await compte(table);
    propre(await ensemble(g));
    expect(await compte(table)).toBe(avant + 1);
  });
  it("dix photos différentes, chacune envoyée trois fois", async () => {
    const avant = await compte("media_assets");
    for (let i = 0; i < 10; i++) {
      const bytes = jpeg(`rgb(${i * 20}, 90, 60)`);
      expect(await ensemble(() => me.uploadMedia(ctx, { bytes, title: `Plat ${i}` }))).toEqual(["ok", "ok", "ok"]);
    }
    expect(await compte("media_assets")).toBe(avant + 10);
  });
  it("les réglages jamais enregistrés", async () => {
    propre(await ensemble(() => reReglages.saveSettings(ctx, lieu, { signature: "L'équipe" })));
    propre(await ensemble(() => en.saveCompetitors(ctx, lieu, "bistrot.voisin")));
    propre(await ensemble(() => rc.saveCardLogo(ctx, lieu, "remove")));
    propre(await ensemble(() => disconnectMeta(ctx, lieu)));
  });
});

describe("terminer trois fois au même instant", () => {
  it.each([true, false])("l'envoi d'une vidéo (index devant : %s)", async (devant) => {
    const bytes = tinyMp4(8, devant);
    const v = await vi.startVideoUpload(ctx, lieu, { fileName: "plat.mp4", mime: "video/mp4", size: bytes.length });
    propre(await ensemble(() => vi.putVideoPart(ctx, v.id, 0, bytes)));
    expect(await ensemble(() => vi.finishVideoUpload(ctx, v.id))).toEqual(["ok", "ok", "ok"]);
    const traces = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "social.video_upload"), eq(schema.auditLog.entityId, v.id)));
    expect(traces).toHaveLength(1);
  });
  it("les étapes d'une publication Xiaohongshu", async () => {
    const [p] = await db.select().from(schema.xiaohongshuPosts);
    for (const g of [xhs.markXhsPublished, xhs.reopenXhsPost, xhs.cancelXhsPost])
      expect((await ensemble(() => g(ctx, p!.id))).sort()).toEqual(["ok", "refus", "refus"]);
  });
  it("la copie d'une publication vers un autre restaurant", async () => {
    const [e] = await db.select().from(schema.establishments).where(eq(schema.establishments.id, lieu));
    const autre = (await createEstablishment(ctx, { companyId: e!.companyId, name: "Brasserie" })).id;
    const [p] = await db.select().from(schema.socialPosts);
    const avant = await compte("social_posts");
    propre(await ensemble(() => en.copyPostToEstablishments(ctx, { postId: p!.id, establishmentIds: [autre] }, NOW)));
    expect(await compte("social_posts")).toBe(avant + 1);
  });
  it("annuler ou supprimer", async () => {
    const [p] = await db.select().from(schema.socialPosts);
    const [g] = await db.select().from(schema.googlePosts);
    const [a] = await db.select().from(schema.reviews);
    const [f] = await db.select({ id: schema.marketingFiles.id }).from(schema.marketingFiles);
    propre(await ensemble(() => so.cancelPost(ctx, p!.id)));
    propre(await ensemble(() => gp.cancelGooglePost(ctx, g!.id)));
    propre(await ensemble(() => reReponses.deleteReview(ctx, a!.id)));
    propre(await ensemble(() => mf.archiveMarketingFile(ctx, f!.id)));
    propre(await ensemble(() => me.setMediaArchived(ctx, photo, true)));
  });
});
