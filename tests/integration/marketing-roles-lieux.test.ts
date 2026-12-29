/**
 * Appli Marketing, tour 58 : une fiche d'un restaurant auquel la personne n'a pas accès (même société), ou un compte en
 * lecture seule. Chaque geste est refusé et aucune ligne ne change.
 */
import { randomUUID } from "node:crypto";
import { createCanvas } from "@napi-rs/canvas";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/errors";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { postHold } from "@/lib/services/marketing/social-envoi";
import * as gpBase from "@/lib/services/marketing/google-posts";
import * as gpBrouillons from "@/lib/services/marketing/google-posts-brouillons";
import * as gpReglages from "@/lib/services/marketing/google-posts-reglages";
import * as gpVisuels from "@/lib/services/marketing/google-posts-visuels";
import * as xhsBase from "@/lib/services/marketing/xiaohongshu";
import * as xhsCommun from "@/lib/services/marketing/xiaohongshu-commun";
import * as xhsPublications from "@/lib/services/marketing/xiaohongshu-publications";
import * as xhsAuto from "@/lib/services/marketing/xiaohongshu-auto";
import * as soBase from "@/lib/services/marketing/social";
import * as el from "@/lib/services/marketing/social-en-ligne";
import * as goEl from "@/lib/services/marketing/google-posts-en-ligne";
import * as soConnexion from "@/lib/services/marketing/social-connexion";
import * as soImages from "@/lib/services/marketing/social-images";
import * as soPage from "@/lib/services/marketing/social-page";
import * as soReglages from "@/lib/services/marketing/social-reglages";
import * as en from "@/lib/services/marketing/social-engagement";
import * as vi from "@/lib/services/marketing/social-video";
import * as reLecture from "@/lib/services/marketing/reputation-lecture";
import * as reReponses from "@/lib/services/marketing/reputation-reponses";
import * as reAttribution from "@/lib/services/marketing/reputation-attribution";
import * as reReglages from "@/lib/services/marketing/reputation-reglages";
import * as re from "@/lib/services/marketing/reputation";
import * as au from "@/lib/services/marketing/avis-auto-actions";
import * as me from "@/lib/services/marketing/media";
import * as lp from "@/lib/services/marketing/google-listing-photos";
import * as mf from "@/lib/services/marketing/marketing-files";
import * as rc from "@/lib/services/marketing/review-card";
import { makeTenant, resetTestDatabase } from "./helpers";

const xhs = { ...xhsBase, ...xhsCommun, ...xhsPublications, ...xhsAuto };

// Services répartis en plusieurs fichiers : chaque geste garde un seul nom d'accès dans ce test.
const gp = { ...gpBase, ...gpBrouillons, ...gpReglages, ...gpVisuels };
const so = { ...soBase, ...soConnexion, ...soImages, ...soPage, ...soReglages };

const NOW = new Date("2026-12-25T10:00:00Z");
const JOUR = "2026-12-28T12:00";
const actu = {
  topicType: "STANDARD",
  summary: "Nouveau plat du jour, venez le goûter.",
  scheduledFor: JOUR,
} as unknown as Parameters<typeof gp.createGooglePost>[2];
const post = { networks: ["facebook"], caption: "Bonjour", scheduledAt: JOUR };
const jpeg = () => new Uint8Array(createCanvas(1200, 1500).toBuffer("image/jpeg"));

type Ids = Record<"actu" | "xhs" | "post" | "video" | "avis" | "photo" | "fichier" | "lieu", string>;
let ids: Ids;
let gerant: AccessContext;
let lecteur: AccessContext;
type Geste = (c: AccessContext) => Promise<unknown>;
const LECTURES: Record<string, Geste> = {
  getGooglePost: (c) => gp.getGooglePost(c, ids.actu),
  getXhsPost: (c) => xhs.getXhsPost(c, ids.xhs),
  readXhsPhoto: (c) => xhs.readXhsPhoto(c, ids.xhs, 0),
  getPost: (c) => so.getPost(c, ids.post),
  getReview: (c) => reLecture.getReview(c, ids.avis),
  readMedia: (c) => me.readMedia(c, ids.photo),
  waitingGooglePosts: (c) => gp.waitingGooglePosts(c, ids.lieu, NOW),
  postHold: (c) => postHold(c, ids.post),
  readMediaThumb: (c) => me.readMediaThumb(c, ids.photo),
  readMarketingFile: (c) => mf.readMarketingFile(c, ids.fichier),
  listXhsPosts: (c) => xhs.listXhsPosts(c, ids.lieu),
  listXhsOlder: (c) => xhs.listXhsOlder(c, ids.lieu),
  getSocialSettings: (c) => so.getSocialSettings(c, ids.lieu),
  listMarketingFiles: (c) => mf.listMarketingFiles(c, ids.lieu),
  getReviewCard: (c) => rc.getReviewCard(c, ids.lieu),
  listingPhotos: (c) => lp.listingPhotos(c, ids.lieu),
};
const ECRITURES: Record<string, Geste> = {
  createGooglePost: (c) => gp.createGooglePost(c, ids.lieu, actu, NOW),
  updateGooglePost: (c) => gp.updateGooglePost(c, ids.actu, actu, NOW),
  approveGooglePost: (c) => gp.approveGooglePost(c, ids.actu),
  publishGooglePostNow: (c) => gp.publishGooglePostNow(c, ids.actu),
  retryGooglePost: (c) => gp.retryGooglePost(c, ids.actu),
  cancelGooglePost: (c) => gp.cancelGooglePost(c, ids.actu),
  restoreGooglePost: (c) => gp.restoreGooglePost(c, ids.actu),
  correctOnGoogle: (c) => goEl.correctOnGoogle(c, ids.actu, "Texte corrigé en ligne"),
  removeFromGoogle: (c) => gp.removeFromGoogle(c, ids.actu),
  regenerateSuggestion: (c) => gp.regenerateSuggestion(c, ids.actu),
  approveXhsPost: (c) => xhs.approveXhsPost(c, ids.xhs),
  cancelXhsPost: (c) => xhs.cancelXhsPost(c, ids.xhs),
  reopenXhsPost: (c) => xhs.reopenXhsPost(c, ids.xhs),
  markXhsPublished: (c) => xhs.markXhsPublished(c, ids.xhs),
  snoozeXhsPost: (c) => xhs.snoozeXhsPost(c, ids.xhs),
  xhsCommentsSeen: (c) => xhs.xhsCommentsSeen(c, ids.xhs),
  saveXhsStats: (c) => xhs.saveXhsStats(c, ids.xhs, { views: "1" }),
  linkXhsAccount: (c) => xhs.linkXhsAccount(c, { establishmentId: ids.lieu, name: "Bistrot", profile: "" }),
  unlinkXhsAccount: (c) => xhs.unlinkXhsAccount(c, ids.lieu),
  updatePost: (c) => so.updatePost(c, ids.post, post, NOW),
  approvePost: (c) => so.approvePost(c, ids.post),
  cancelPost: (c) => so.cancelPost(c, ids.post),
  retryPost: (c) => so.retryPost(c, ids.post),
  correctFacebookPost: (c) => el.correctFacebookPost(c, ids.post, "Texte"),
  removeFacebookPost: (c) => el.removeFacebookPost(c, ids.post),
  copyPost: (c) => en.copyPostToEstablishments(c, { postId: ids.post, establishmentIds: [ids.lieu] }, NOW),
  replyToPostComment: (c) =>
    en.replyToPostComment(c, { postId: ids.post, network: "facebook", commentId: "1", message: "Merci !" }),
  saveCompetitors: (c) => en.saveCompetitors(c, ids.lieu, "bistrot"),
  disconnectMeta: (c) => so.disconnectMeta(c, ids.lieu),
  saveFacebookPage: (c) => so.saveFacebookPage(c, ids.lieu, { about: "", phone: "", website: "", email: "" }),
  startVideoUpload: (c) => vi.startVideoUpload(c, ids.lieu, { fileName: "a.mp4", mime: "video/mp4", size: 1000 }),
  putVideoPart: (c) => vi.putVideoPart(c, ids.video, 0, new Uint8Array(4)),
  finishVideoUpload: (c) => vi.finishVideoUpload(c, ids.video),
  saveReply: (c) => reReponses.saveReply(c, ids.avis, "Merci beaucoup"),
  saveNote: (c) => reReponses.saveNote(c, ids.avis, "à rappeler"),
  deleteReview: (c) => reReponses.deleteReview(c, ids.avis),
  assignReview: (c) => reAttribution.assignReview(c, ids.avis, null),
  saveSettings: (c) => reReglages.saveSettings(c, ids.lieu, { signature: "L'équipe" }),
  publishReply: (c) => au.publishReply(c, ids.avis, "Merci beaucoup"),
  removePublishedReply: (c) => au.removePublishedReply(c, ids.avis, "Merci"),
  publishNow: (c) => au.publishNow(c, ids.avis),
  cancelScheduledReply: (c) => au.cancelScheduledReply(c, ids.avis),
  editScheduledReply: (c) => au.editScheduledReply(c, ids.avis, "Merci beaucoup"),
  updateMedia: (c) => me.updateMedia(c, ids.photo, { title: "Plat" }),
  setMediaArchived: (c) => me.setMediaArchived(c, ids.photo, true),
  sendPhotoToListing: (c) =>
    lp.sendPhotoToListing(c, { establishmentId: ids.lieu, mediaId: ids.photo, category: "FOOD_AND_DRINK" }, NOW),
  removePhotoFromListing: (c) => lp.removePhotoFromListing(c, { establishmentId: ids.lieu, mediaId: ids.photo }, NOW),
  updateMarketingFile: (c) => mf.updateMarketingFile(c, ids.fichier, { title: "Menu", kind: "menu" }),
  archiveMarketingFile: (c) => mf.archiveMarketingFile(c, ids.fichier),
  restoreMarketingFile: (c) => mf.restoreMarketingFile(c, ids.fichier),
  saveCardLogo: (c) => rc.saveCardLogo(c, ids.lieu, "remove"),
};

const TABLES = [
  "google_posts",
  "xiaohongshu_posts",
  "xiaohongshu_profiles",
  "social_posts",
  "social_settings",
  "social_videos",
  "social_video_parts",
  "reviews",
  "review_publications",
  "media_assets",
  "marketing_files",
  "audit_log",
];
const etat = async () => {
  const out: Record<string, string> = {};
  for (const t of TABLES) {
    const { rows } = await pool.query(
      `select coalesce(md5(string_agg(x::text, '|' order by x::text)), '') h from ${t} x`,
    );
    out[t] = rows[0].h;
  }
  return out;
};
const refus = async (g: () => Promise<unknown>) => {
  try {
    return `accepté : ${JSON.stringify(await g())?.slice(0, 80)}`;
  } catch (e) {
    if (e instanceof PermissionDeniedError) return "droit";
    if (e instanceof DomainError) return `refus : ${e.message}`;
    return `erreur technique : ${String((e as { cause?: Error }).cause ?? e).slice(0, 120)}`;
  }
};

beforeAll(async () => {
  await resetTestDatabase();
  const A = await makeTenant("Société A");
  const co = await createCompany(A.ctx, { legalName: "Avis SAS" });
  const lieu = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot fermé pour lui" })).id;
  const sien = (await createEstablishment(A.ctx, { companyId: co.id, name: "Son bistrot" })).id;
  gerant = { ...A.ctx, role: "manager", establishmentIds: [sien] };
  lecteur = { ...A.ctx, role: "viewer" };
  const base = { organizationId: A.org.id, establishmentId: lieu };
  const photo = await me.uploadMedia(A.ctx, { bytes: jpeg(), title: "Salle", establishmentId: lieu });
  const avis = await re.addReview(
    A.ctx,
    {
      establishmentId: lieu,
      source: "google",
      rating: 2,
      author: "Client",
      body: "Trop long.",
      reviewedOn: "2026-12-20",
    } as never,
    "2026-12-25",
  );
  const [v] = await db
    .insert(schema.socialVideos)
    .values({
      ...base,
      fileName: "a.mp4",
      mime: "video/mp4",
      size: 4,
      parts: 1,
      seconds: 8,
      status: "envoi",
      publicToken: randomUUID(),
      createdBy: A.ctx.userId,
    })
    .returning();
  const [p] = await db
    .insert(schema.socialPosts)
    .values({
      ...base,
      source: "manuel",
      publicToken: "tour58",
      kind: "post",
      networks: ["facebook"],
      caption: "Le tartare",
      mediaIds: [photo.id],
      status: "a_valider",
      scheduledAt: new Date("2026-12-28T11:00:00Z"),
      createdBy: A.ctx.userId,
    })
    .returning();
  ids = {
    lieu,
    photo: photo.id,
    avis: typeof avis === "string" ? avis : (avis as { id: string }).id,
    video: v!.id,
    post: p!.id,
    actu: await gp.createGooglePost(A.ctx, lieu, actu, NOW),
    xhs: (await xhs.saveXhsPost(
      A.ctx,
      {
        establishmentId: lieu,
        kind: "ambiance",
        label: "Le restaurant",
        title: "巴黎餐厅",
        body: "在巴黎找地方吃饭吗？",
        french: "",
        hashtags: ["巴黎"],
        mediaIds: [photo.id],
        day: "2026-12-28",
        time: "12:00",
      },
      NOW,
    )) as string,
    fichier: await mf.addMarketingFile(A.ctx, {
      establishmentId: lieu,
      kind: "menu",
      fileName: "logo.jpg",
      bytes: jpeg(),
    }),
  };
  await db.insert(schema.reviewPublications).values({
    ...base,
    reviewId: ids.avis,
    status: "scheduled",
    rating: 2,
    text: "Merci de votre retour.",
    scheduledFor: new Date("2026-12-28T11:00:00Z"),
  });
});
afterAll(() => pool.end());

describe("restaurant fermé à la personne, dans la même société", () => {
  it.each(Object.entries({ ...LECTURES, ...ECRITURES }))("%s", async (_n, g) => {
    const avant = await etat();
    expect(await refus(() => g(gerant))).toMatch(/^droit$|^refus : .*(introuvable|n'existe|accès)/i);
    expect(await etat()).toEqual(avant);
  });
});
describe("compte en lecture seule", () => {
  it.each(Object.entries(ECRITURES))("%s", async (_n, g) => {
    const avant = await etat();
    expect(await refus(() => g(lecteur))).toBe("droit");
    expect(await etat()).toEqual(avant);
  });
});
