/**
 * Appli Marketing, tour 57 : chaque geste appelé avec un identifiant abîmé, inconnu ou d'une autre société répond par un
 * refus écrit pour la personne, jamais par une erreur technique, et rien n'est lu ni changé chez l'autre.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createCanvas } from "@napi-rs/canvas";
import { pool } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { DomainError } from "@/lib/errors";
import { ZodError } from "zod";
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
import * as reReponses from "@/lib/services/marketing/reputation-reponses";
import * as reLecture from "@/lib/services/marketing/reputation-lecture";
import * as reAttribution from "@/lib/services/marketing/reputation-attribution";
import * as reReglages from "@/lib/services/marketing/reputation-reglages";
import * as au from "@/lib/services/marketing/avis-auto-actions";
import { getAutopublish } from "@/lib/services/marketing/review-autopublish";
import * as me from "@/lib/services/marketing/media";
import * as bo from "@/lib/services/marketing/google-booking-button";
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
  ctaType: null,
  ctaUrl: null,
  eventTitle: null,
  eventStartDate: null,
  eventStartTime: null,
  eventEndDate: null,
  eventEndTime: null,
  offerCoupon: null,
  offerUrl: null,
  offerTerms: null,
  scheduledFor: JOUR,
} as unknown as Parameters<typeof gp.createGooglePost>[2];
const post = { networks: ["facebook"], caption: "Bonjour", scheduledAt: JOUR };
const xhsPost = (o: object) =>
  ({
    id: null,
    kind: "ambiance",
    label: "Le restaurant",
    title: "巴黎餐厅",
    body: "在巴黎找地方吃饭吗？",
    french: "",
    hashtags: ["巴黎"],
    mediaIds: [],
    day: "2026-12-28",
    time: "12:00",
    ...o,
  }) as unknown as Parameters<typeof xhs.saveXhsPost>[1];

type Geste = (ctx: AccessContext, id: string) => Promise<unknown>;
/** Gestes qui reçoivent l'identifiant d'une fiche. */
const FICHES: Record<string, Geste> = {
  getGooglePost: (c, i) => gp.getGooglePost(c, i),
  updateGooglePost: (c, i) => gp.updateGooglePost(c, i, actu, NOW),
  approveGooglePost: (c, i) => gp.approveGooglePost(c, i),
  publishGooglePostNow: (c, i) => gp.publishGooglePostNow(c, i),
  retryGooglePost: (c, i) => gp.retryGooglePost(c, i),
  cancelGooglePost: (c, i) => gp.cancelGooglePost(c, i),
  restoreGooglePost: (c, i) => gp.restoreGooglePost(c, i),
  correctOnGoogle: (c, i) => goEl.correctOnGoogle(c, i, "Texte corrigé en ligne"),
  removeFromGoogle: (c, i) => gp.removeFromGoogle(c, i),
  regenerateSuggestion: (c, i) => gp.regenerateSuggestion(c, i),
  getXhsPost: (c, i) => xhs.getXhsPost(c, i),
  approveXhsPost: (c, i) => xhs.approveXhsPost(c, i),
  cancelXhsPost: (c, i) => xhs.cancelXhsPost(c, i),
  reopenXhsPost: (c, i) => xhs.reopenXhsPost(c, i),
  markXhsPublished: (c, i) => xhs.markXhsPublished(c, i),
  snoozeXhsPost: (c, i) => xhs.snoozeXhsPost(c, i),
  xhsCommentsSeen: (c, i) => xhs.xhsCommentsSeen(c, i),
  saveXhsStats: (c, i) => xhs.saveXhsStats(c, i, { views: "1" }),
  readXhsPhoto: (c, i) => xhs.readXhsPhoto(c, i, 0),
  getPost: (c, i) => so.getPost(c, i),
  postHold: (c, i) => postHold(c, i),
  updatePost: (c, i) => so.updatePost(c, i, post, NOW),
  approvePost: (c, i) => so.approvePost(c, i),
  cancelPost: (c, i) => so.cancelPost(c, i),
  retryPost: (c, i) => so.retryPost(c, i),
  correctFacebookPost: (c, i) => el.correctFacebookPost(c, i, "Texte"),
  removeFacebookPost: (c, i) => el.removeFacebookPost(c, i),
  replyToPostComment: (c, i) =>
    en.replyToPostComment(c, { postId: i, network: "facebook", commentId: "1", message: "Merci !" }),
  setCommentAside: (c, i) => en.setCommentAside(c, { postId: i, network: "facebook", commentId: "1234", aside: true }),
  putVideoPart: (c, i) => vi.putVideoPart(c, i, 0, new Uint8Array(4)),
  finishVideoUpload: (c, i) => vi.finishVideoUpload(c, i),
  saveReply: (c, i) => reReponses.saveReply(c, i, "Merci beaucoup"),
  saveNote: (c, i) => reReponses.saveNote(c, i, "à rappeler"),
  deleteReview: (c, i) => reReponses.deleteReview(c, i),
  getReview: (c, i) => reLecture.getReview(c, i),
  assignReview: (c, i) => reAttribution.assignReview(c, i, null),
  publishReply: (c, i) => au.publishReply(c, i, "Merci beaucoup"),
  removePublishedReply: (c, i) => au.removePublishedReply(c, i, "Merci"),
  publishNow: (c, i) => au.publishNow(c, i),
  cancelScheduledReply: (c, i) => au.cancelScheduledReply(c, i),
  editScheduledReply: (c, i) => au.editScheduledReply(c, i, "Merci beaucoup"),
  updateMedia: (c, i) => me.updateMedia(c, i, { title: "Plat" }),
  setMediaArchived: (c, i) => me.setMediaArchived(c, i, true),
  readMedia: (c, i) => me.readMedia(c, i),
  readMediaThumb: (c, i) => me.readMediaThumb(c, i),
  updateMarketingFile: (c, i) => mf.updateMarketingFile(c, i, { title: "Menu", kind: "menu" }),
  archiveMarketingFile: (c, i) => mf.archiveMarketingFile(c, i),
  restoreMarketingFile: (c, i) => mf.restoreMarketingFile(c, i),
  readMarketingFile: (c, i) => mf.readMarketingFile(c, i),
};
/** Gestes qui reçoivent l'établissement. */
const LIEUX: Record<string, Geste> = {
  createGooglePost: (c, e) => gp.createGooglePost(c, e, actu, NOW),
  getGooglePostSettings: (c, e) => gp.getGooglePostSettings(c, e),
  googlePostNothingToTell: (c, e) => gp.googlePostNothingToTell(c, e),
  googlePostPhotos: (c, e) => gp.googlePostPhotos(c, e),
  googlePhotoLibrary: (c, e) => gp.googlePhotoLibrary(c, e),
  removeGoogleButton: (c, e) => bo.removeGoogleButton(c, e, "https://altair.test"),
  linkXhsAccount: (c, e) => xhs.linkXhsAccount(c, { establishmentId: e, name: "Bistrot", profile: "" }),
  unlinkXhsAccount: (c, e) => xhs.unlinkXhsAccount(c, e),
  listXhsPosts: (c, e) => xhs.listXhsPosts(c, e),
  listXhsOlder: (c, e) => xhs.listXhsOlder(c, e),
  saveXhsPost: (c, e) => xhs.saveXhsPost(c, xhsPost({ establishmentId: e }), NOW),
  getSocialSettings: (c, e) => so.getSocialSettings(c, e),
  disconnectMeta: (c, e) => so.disconnectMeta(c, e),
  chooseMetaPage: (c, e) => so.chooseMetaPage(c, e, "1"),
  saveFacebookPage: (c, e) => so.saveFacebookPage(c, e, { about: "", phone: "", website: "", email: "" }),
  socialPhotoLibrary: (c, e) => so.socialPhotoLibrary(c, e),
  listRecentComments: (c, e) => en.listRecentComments(c, e, null),
  commentsWaiting: (c, e) => en.commentsWaiting(c, e),
  saveCompetitors: (c, e) => en.saveCompetitors(c, e, "bistrot"),
  startVideoUpload: (c, e) => vi.startVideoUpload(c, e, { fileName: "a.mp4", mime: "video/mp4", size: 1000 }),
  getSettings: (c, e) => reReglages.getSettings(c, e),
  saveSettings: (c, e) => reReglages.saveSettings(c, e, { signature: "L'équipe" }),
  getAutopublish: (c, e) => getAutopublish(c, e),
  removedPhotos: (c, e) => me.removedPhotos(c, e),
  listingPhotos: (c, e) => lp.listingPhotos(c, e),
  listMarketingFiles: (c, e) => mf.listMarketingFiles(c, e),
  getReviewCard: (c, e) => rc.getReviewCard(c, e),
  saveCardLogo: (c, e) => rc.saveCardLogo(c, e, "remove"),
};
const ABIMES = [
  "",
  "x",
  "undefined",
  "' OR 1=1 --",
  "a\u0000b",
  "00000000-0000-4000-8000-000000000000",
  "é".repeat(500),
];

let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let photoB = "";
let estB = "";
let estA = "";
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Société A");
  B = await makeTenant("Société B");
  const co = await createCompany(B.ctx, { legalName: "Autre SAS" });
  estB = (await createEstablishment(B.ctx, { companyId: co.id, name: "Bistrot B" })).id;
  const coA = await createCompany(A.ctx, { legalName: "Avis SAS" });
  estA = (await createEstablishment(A.ctx, { companyId: coA.id, name: "Bistrot A" })).id;
  const bytes = new Uint8Array(createCanvas(1200, 1500).toBuffer("image/jpeg"));
  photoB = (await me.uploadMedia(B.ctx, { bytes, title: "Photo de B" })) as unknown as string;
});
afterAll(() => pool.end());

const refus = async (geste: () => Promise<unknown>) => {
  try {
    const r = await geste();
    return r === null || r === undefined || r === false ? "rien" : `accepté : ${JSON.stringify(r).slice(0, 80)}`;
  } catch (e) {
    if (e instanceof DomainError || e instanceof PermissionDeniedError || e instanceof ZodError) return "refus";
    return `erreur technique : ${e instanceof Error ? `${e.name} ${String((e as { cause?: Error }).cause ?? e.message).slice(0, 120)}` : e}`;
  }
};

describe("identifiants abîmés ou d'une autre société", () => {
  it.each(Object.entries({ ...FICHES, ...LIEUX }))("%s", async (_nom, geste) => {
    for (const id of ABIMES)
      expect([id, await refus(() => geste(A.ctx, id))]).toEqual([id, expect.stringMatching(/^(refus|rien)$/)]);
  });
  it.each(Object.entries(LIEUX))("%s : établissement d'une autre société", async (_nom, geste) => {
    expect(await refus(() => geste(A.ctx, estB))).toBe("refus");
  });
  it("photo d'une autre société", async () => {
    const id = typeof photoB === "string" ? photoB : (photoB as { id: string }).id;
    for (const n of ["updateMedia", "setMediaArchived", "readMedia", "readMediaThumb"])
      expect([n, await refus(() => FICHES[n]!(A.ctx, id))]).toEqual([n, "refus"]);
  });

  // Une action est une adresse publique : un compte connecté peut l'appeler avec autre chose que le formulaire.
  const DATES = ["", "demain", "9999-99-99T99:99", "2026-02-30T12:00", "0001-01-01T00:00", "99999-01-01T12:00"];
  const LISTES = [["x"], [""], ["a\u0000b"], ["00000000-0000-4000-8000-000000000000"], new Array(200).fill("x")];
  it.each(DATES)("date « %s »", async (d) => {
    const [jour = "", heure = ""] = d.split("T");
    const gestes = {
      actualite: () => gp.createGooglePost(A.ctx, estA, { ...actu, scheduledFor: d }, NOW),
      evenement: () =>
        gp.createGooglePost(
          A.ctx,
          estA,
          {
            ...actu,
            topicType: "EVENT",
            eventTitle: "Fête",
            eventStartDate: jour,
            eventEndDate: jour,
            eventStartTime: heure,
          },
          NOW,
        ),
      photo: () =>
        so.schedulePhotoPost(
          A.ctx,
          {
            establishmentId: estA,
            mediaIds: [],
            kind: "post",
            networks: ["facebook"],
            caption: "a",
            scheduledAt: d,
          } as never,
          NOW,
        ),
      video: () => so.scheduleVideoPost(A.ctx, { ...post, establishmentId: estA, videoId: "x", scheduledAt: d }, NOW),
      xiaohongshu: () => xhs.saveXhsPost(A.ctx, xhsPost({ establishmentId: estA, day: jour, time: heure }), NOW),
      fichier: () =>
        mf.addMarketingFile(A.ctx, {
          establishmentId: estA,
          kind: "menu",
          fileName: "a.pdf",
          fileDate: d || "x",
          bytes: new TextEncoder().encode("%PDF-1.4 rien"),
        }),
    };
    for (const [nom, g] of Object.entries(gestes)) expect([nom, await refus(g)]).toEqual([nom, "refus"]);
  });
  it.each(LISTES.map((l) => [l]))("liste de photos %j", async (l) => {
    const gestes = {
      photos: () =>
        so.schedulePhotoPost(
          A.ctx,
          {
            establishmentId: estA,
            mediaIds: l,
            kind: "carrousel",
            networks: l,
            caption: "a",
            scheduledAt: JOUR,
          } as never,
          NOW,
        ),
      photosReseauJuste: () =>
        so.schedulePhotoPost(
          A.ctx,
          {
            establishmentId: estA,
            mediaIds: l,
            kind: "post",
            networks: ["facebook"],
            caption: "a",
            scheduledAt: JOUR,
          } as never,
          NOW,
        ),
      xiaohongshu: () => xhs.saveXhsPost(A.ctx, xhsPost({ establishmentId: estA, mediaIds: l, hashtags: l }), NOW),
      copie: () => en.copyPostToEstablishments(A.ctx, { postId: l[0]!, establishmentIds: l }, NOW),
      fiche: () => lp.sendPhotoToListing(A.ctx, { establishmentId: estA, mediaId: l[0]!, category: l[0]! }, NOW),
      retrait: () => lp.removePhotoFromListing(A.ctx, { establishmentId: estA, mediaId: l[0]! }, NOW),
    };
    for (const [nom, g] of Object.entries(gestes)) expect([nom, await refus(g)]).toEqual([nom, "refus"]);
  });
  it("Xiaohongshu : une saisie incomplète est refusée avec un message", async () => {
    for (const o of [
      null,
      {},
      { establishmentId: estA },
      { ...xhsPost({ establishmentId: estA }), mediaIds: null, title: 3 },
    ])
      expect(await refus(() => xhs.saveXhsPost(A.ctx, o as never, NOW))).toBe("refus");
  });
  it("Xiaohongshu : le caractère nul d'un texte copié d'un PDF ne fait pas échouer l'enregistrement", async () => {
    const photo = await me.uploadMedia(A.ctx, {
      bytes: new Uint8Array(createCanvas(1200, 1500).toBuffer("image/jpeg")),
      title: "Salle",
    });
    const id = typeof photo === "string" ? photo : (photo as { id: string }).id;
    const r = await refus(() =>
      xhs.saveXhsPost(
        A.ctx,
        xhsPost({ establishmentId: estA, mediaIds: [id], body: "在巴黎\u0000找地方吃饭吗？" }),
        NOW,
      ),
    );
    expect(r).toMatch(/^accepté/);
  });
});
