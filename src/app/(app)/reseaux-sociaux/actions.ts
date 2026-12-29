"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { SocialError } from "@/lib/services/marketing/social-commun";
import {
  approvePost,
  cancelPost,
  getPost,
  retryPost,
  schedulePhotoPost,
  scheduleVideoPost,
  updatePost,
} from "@/lib/services/marketing/social";
import { postHold } from "@/lib/services/marketing/social-envoi";
import { attachPostImage } from "@/lib/services/marketing/social-images";
import {
  chooseMetaPage,
  disconnectMeta,
  getMetaStatus,
  metaBack,
  saveMetaConnection,
} from "@/lib/services/marketing/social-connexion";
import { pageHoursFrom, saveFacebookPage } from "@/lib/services/marketing/social-page";
import { rememberSocialChoices } from "@/lib/services/marketing/social-reglages";
import { correctFacebookPost, removeFacebookPost } from "@/lib/services/marketing/social-en-ligne";
import { restorePost } from "@/lib/services/marketing/social-remettre";
import { saveSocialAuto } from "@/lib/services/marketing/social-auto";
import type { FormState } from "@/components/ui/action-form";
import { VideoError, finishVideoUpload, putVideoPart, startVideoUpload } from "@/lib/services/marketing/social-video";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { messageAnnulation } from "@/lib/social/en-ligne";
import { parseHashtags, withHashtags } from "@/lib/social/rules";
import { asForm, asNumber, asText } from "@/lib/web/action-args";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { champsInchanges } from "@/lib/web/saisie-fusion";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const on = (f: FormData, k: string) => f.get(k) === "on" || f.get(k) === "1";
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof SocialError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[réseaux sociaux]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}
/** Retour au calendrier après avoir programmé, sur le restaurant de la publication (et non le premier de la liste). */
const programmed = (f: FormData) =>
  `${metaBack(str(f, "back") || "/instagram").replace(/\/(programmer|connexion|photos|statistiques|profil|page)$/, "")}?${new URLSearchParams({ ok: "1", e: str(f, "establishmentId") })}`;
/** Pages des réseaux à rafraîchir (Instagram, Facebook et pages communes). */
function refresh() {
  for (const p of ["/reseaux-sociaux", "/instagram", "/facebook"]) revalidatePath(p, "layout");
}
const done = (message: string): FormState => {
  refresh();
  return { status: "success", message };
};

type VideoStep =
  | { ok: true; id?: string; parts?: number; partBytes?: number; seconds?: number | null; advice?: string | null }
  | { ok: false; message: string };
const videoFail = (e: unknown): VideoStep => {
  if (e instanceof VideoError || e instanceof SocialError || e instanceof PermissionDeniedError)
    return { ok: false, message: e.message };
  console.error("[vidéo]", e);
  return { ok: false, message: "Erreur technique : la vidéo n'est pas partie. Réessayez dans un instant." };
};

/** Vidéo (v0.637) : début d'envoi par morceaux. */
export async function startVideoAction(
  establishmentId: string,
  fileName: string,
  mime: string,
  size: number,
): Promise<VideoStep> {
  size = asNumber(size);
  mime = asText(mime);
  fileName = asText(fileName);
  establishmentId = asText(establishmentId);
  const s = await requirePage("marketing.manage");
  try {
    const r = await startVideoUpload(s.ctx, establishmentId, { fileName, mime, size });
    return { ok: true, id: r.id, parts: r.parts, partBytes: r.partBytes };
  } catch (e) {
    return videoFail(e);
  }
}

/** Un morceau de 4 Mo (FormData : id, idx, part). */
export async function putVideoPartAction(f: FormData): Promise<VideoStep> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  try {
    const part = f.get("part");
    if (!(part instanceof Blob))
      return { ok: false, message: "Une partie de la vidéo n'est pas arrivée : envoyez-la de nouveau." };
    await putVideoPart(s.ctx, str(f, "id"), Number(str(f, "idx")), new Uint8Array(await part.arrayBuffer()));
    return { ok: true };
  } catch (e) {
    return videoFail(e);
  }
}

/** Fin d'envoi : vérification de la vidéo. */
export async function finishVideoAction(id: string): Promise<VideoStep> {
  id = asText(id);
  const s = await requirePage("marketing.manage");
  try {
    const r = await finishVideoUpload(s.ctx, id);
    return { ok: true, id: r.id, seconds: r.seconds, advice: r.advice };
  } catch (e) {
    return videoFail(e);
  }
}

/** Programme la vidéo envoyée (reel Instagram et / ou vidéo Facebook). */
export async function scheduleVideoAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  try {
    if (!str(f, "videoId")) return { status: "error", message: "Envoyez d'abord la vidéo." };
    const id = str(f, "establishmentId");
    const networks = f.getAll("networks").map(String);
    const tags = parseHashtags(str(f, "hashtags"));
    await scheduleVideoPost(s.ctx, {
      establishmentId: id,
      videoId: str(f, "videoId"),
      networks,
      caption: withHashtags(str(f, "caption"), tags),
      scheduledAt: str(f, "scheduledAt"),
    });
    await rememberSocialChoices(s.ctx, id, networks, f.has("hashtags") ? tags : null);
  } catch (e) {
    return fail(e);
  }
  refresh();
  redirect(programmed(f));
}

/** Publication à partir de photos de la photothèque : photo, carrousel ou story. */
export async function schedulePhotoAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  try {
    const id = str(f, "establishmentId");
    const networks = f.getAll("networks").map(String);
    const kind = str(f, "kind");
    const tags = str(f, "hashtags");
    await schedulePhotoPost(s.ctx, {
      establishmentId: id,
      mediaIds: f.getAll("mediaIds").map(String),
      kind,
      networks,
      caption: kind === "story" ? str(f, "caption") : withHashtags(str(f, "caption"), parseHashtags(tags)),
      scheduledAt: str(f, "scheduledAt"),
    });
    await rememberSocialChoices(s.ctx, id, networks, f.has("hashtags") ? parseHashtags(tags) : null);
  } catch (e) {
    return fail(e);
  }
  refresh();
  redirect(programmed(f));
}

/** Publications automatiques d'Instagram et Facebook : jours, heure, sources, et qui valide. */
export async function saveSocialAutoAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  try {
    const autre = await changedByOther(
      s.ctx,
      {
        entityType: "establishment",
        entityId: str(f, "establishmentId"),
        action: "social.auto_save",
        label: "ces réglages",
      },
      f,
    );
    if (autre) return { status: "error", message: autre };
    const { cancelled } = await saveSocialAuto(s.ctx, str(f, "establishmentId"), {
      enabled: on(f, "enabled"),
      networks: f.getAll("networks").map(String),
      mode: "weekdays",
      weekdays: f.getAll("weekdays").map(Number),
      perWeek: Math.max(1, Math.min(7, f.getAll("weekdays").length)),
      time: str(f, "time"),
      srcPhotos: on(f, "srcPhotos"),
      srcClosures: on(f, "srcClosures"),
      srcBestSellers: on(f, "srcBestSellers"),
      srcSeasonal: on(f, "srcSeasonal"),
      srcReviews: on(f, "srcReviews"),
      requireApproval: str(f, "approval") !== "non",
    });
    refresh();
    return done(
      cancelled
        ? `Enregistré. ${cancelled > 1 ? `${cancelled} publications préparées avant sont écartées` : "Une publication préparée avant est écartée"}.`
        : "Enregistré.",
    );
  } catch (e) {
    return fail(e);
  }
}

/** Choix de la page Facebook quand la personne en administre plusieurs. */
export async function chooseMetaPageAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("connect.manage");
  try {
    const name = await chooseMetaPage(s.ctx, str(f, "establishmentId"), str(f, "pageId"));
    return done(`${name} : relié.`);
  } catch (e) {
    return fail(e);
  }
}

/** Infos de la page Facebook modifiées depuis ALTAIR. */
export async function saveFacebookPageAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  try {
    const days: Record<string, string> = {};
    // Seulement ce qui a été touché : les horaires changés entre-temps (collègue, Google) restent en ligne.
    const same = champsInchanges(f);
    for (const d of ["mon", "tue", "wed", "thu", "fri", "sat", "sun"])
      if (!same.has(`h_${d}`)) days[d] = str(f, `h_${d}`);
    const envoyee = await saveFacebookPage(
      s.ctx,
      str(f, "establishmentId"),
      {
        about: str(f, "about"),
        phone: str(f, "phone"),
        website: str(f, "website"),
        email: str(f, "email"),
        hours: pageHoursFrom(days),
      },
      undefined,
      undefined,
      same,
    );
    if (!envoyee) return { status: "success", message: "Rien n'a changé : la page Facebook reste comme elle est." };
  } catch (e) {
    return fail(e);
  }
  return done("Page Facebook mise à jour.");
}

export async function updatePostAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  try {
    await updatePost(
      s.ctx,
      str(f, "id"),
      {
        networks: f.getAll("networks").map(String),
        caption: str(f, "caption"),
        scheduledAt: str(f, "scheduledAt"),
      },
      undefined,
      undefined,
      str(f, "vue"),
    );
    const p = await getPost(s.ctx, str(f, "id"));
    // En échec puis corrigée : elle repart, tout de suite si son heure est passée (C04-379).
    if (
      p.status === "planifie" &&
      p.scheduledAt.getTime() < Date.now() &&
      (await getMetaStatus(s.ctx, p.establishmentId)).state === "connected"
    )
      return done("Publication modifiée : son heure est passée, elle part dans les minutes qui viennent.");
  } catch (e) {
    return fail(e);
  }
  return done("Publication modifiée.");
}

/** Texte d'une publication Facebook déjà en ligne. */
export async function correctFacebookAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  try {
    const changed = await correctFacebookPost(s.ctx, str(f, "id"), str(f, "text"), str(f, "vue"));
    return done(changed ? "Texte corrigé sur Facebook." : "Rien à changer : c'est déjà le texte en ligne.");
  } catch (e) {
    return fail(e);
  }
}

export async function removeFacebookAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  try {
    await removeFacebookPost(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  return done("Publication retirée de Facebook.");
}

export async function approvePostAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  let linked = false,
    late = false;
  try {
    const p = await getPost(s.ctx, str(f, "id"));
    late = p.scheduledAt.getTime() < Date.now();
    await approvePost(s.ctx, p.id, undefined, str(f, "vue"));
    linked = (await getMetaStatus(s.ctx, p.establishmentId)).state === "connected";
  } catch (e) {
    return fail(e);
  }
  return done(
    linked
      ? late
        ? "Publication validée : elle part dans les minutes qui viennent."
        : "Publication validée : elle partira à l'heure prévue."
      : "Publication validée : reliez Instagram et Facebook (Réglages › Connexions) pour qu'elle parte. Plus de 24 h après l'heure prévue, elle ne part plus seule.",
  );
}

export async function cancelPostAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  try {
    return done(messageAnnulation(await cancelPost(s.ctx, str(f, "id"))));
  } catch (e) {
    return fail(e);
  }
}

export async function restorePostAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  try {
    await restorePost(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  return done("Publication remise : validez-la pour qu'elle parte.");
}

export async function retryPostAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  let hold: string | null;
  try {
    await retryPost(s.ctx, str(f, "id"));
    hold = await postHold(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  return done(hold ? `Nouvel essai enregistré, en attente. ${hold}` : "Nouvel essai programmé.");
}

/** Image PNG dessinée par le navigateur (rendu automatique du calendrier). */
export async function attachImageAction(id: string, f: FormData): Promise<{ ok: boolean; message: string | null }> {
  f = asForm(f);
  id = asText(id);
  const s = await requirePage("marketing.manage");
  try {
    const file = f.get("image");
    if (!(file instanceof File)) throw new SocialError("Image absente.");
    await attachPostImage(s.ctx, id, await octetsRecus(file));
  } catch (e) {
    const r = fail(e);
    return { ok: false, message: r.message };
  }
  refresh();
  return { ok: true, message: null };
}

export async function connectMetaAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("connect.manage");
  let r: { ok: boolean; error: string | null };
  try {
    r = await saveMetaConnection(s.ctx, str(f, "establishmentId"), str(f, "token"), str(f, "pageId"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return r.ok
    ? { status: "success", message: "Page Facebook reliée et vérifiée." }
    : { status: "error", message: `Accès enregistré mais refusé par Meta : ${r.error}` };
}

export async function disconnectMetaAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("connect.manage");
  try {
    await disconnectMeta(s.ctx, str(f, "establishmentId"));
  } catch (e) {
    return fail(e);
  }
  return done(
    "Connexion Meta retirée : l'accès est effacé d'ALTAIR. Pour le retirer aussi chez Facebook : Paramètres › Intégrations professionnelles, puis ALTAIR.",
  );
}
