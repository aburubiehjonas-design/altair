"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  SocialError,
  approvePost,
  attachPostImage,
  cancelPost,
  chooseMetaPage,
  disconnectMeta,
  getSocialSettings,
  metaBack,
  pageHoursFrom,
  retryPost,
  saveFacebookPage,
  saveMetaConnection,
  saveSocialSettings,
  schedulePhotoPost,
  schedulePost,
  updatePost,
} from "@/lib/services/marketing/social";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const on = (f: FormData, k: string) => f.get(k) === "on" || f.get(k) === "1";
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof SocialError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[réseaux sociaux]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
/** Pages des réseaux à rafraîchir (Instagram, Facebook et pages communes). */
function refresh() {
  for (const p of ["/reseaux-sociaux", "/instagram", "/facebook"]) revalidatePath(p, "layout");
}
const done = (message: string): FormState => {
  refresh();
  return { status: "success", message };
};

export async function scheduleAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try {
    await schedulePost(s.ctx, {
      visualId: str(f, "visualId"),
      networks: f.getAll("networks").map(String),
      caption: str(f, "caption"),
      scheduledAt: str(f, "scheduledAt"),
      kind: str(f, "kind"),
    });
  } catch (e) {
    return fail(e);
  }
  refresh();
  redirect(
    `${metaBack(str(f, "back") || "/instagram").replace(/\/(programmer|connexion|photos|statistiques|profil|page)$/, "")}?ok=1`,
  );
}

/** Publication à partir de photos de la photothèque : photo, carrousel ou story. */
export async function schedulePhotoAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try {
    await schedulePhotoPost(s.ctx, {
      establishmentId: str(f, "establishmentId"),
      mediaIds: f.getAll("mediaIds").map(String),
      kind: str(f, "kind"),
      networks: f.getAll("networks").map(String),
      caption: str(f, "caption"),
      scheduledAt: str(f, "scheduledAt"),
    });
  } catch (e) {
    return fail(e);
  }
  refresh();
  redirect(
    `${metaBack(str(f, "back") || "/instagram").replace(/\/(programmer|connexion|photos|statistiques|profil|page)$/, "")}?ok=1`,
  );
}

/** Ma photothèque publiée seule : interrupteur, nombre par semaine et heure (les autres réglages restent tels quels). */
export async function savePhotoAutoAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try {
    const id = str(f, "establishmentId");
    const cur = await getSocialSettings(s.ctx, id);
    await saveSocialSettings(s.ctx, id, {
      ...cur,
      autoPhotos: on(f, "autoPhotos"),
      photosPerWeek: str(f, "photosPerWeek") || "3",
      photoTime: str(f, "photoTime") || "12:00",
    });
  } catch (e) {
    return fail(e);
  }
  return done("Réglage enregistré.");
}

/** Choix de la page Facebook quand la personne en administre plusieurs. */
export async function chooseMetaPageAction(_p: FormState, f: FormData): Promise<FormState> {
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
  const s = await requirePage("marketing.manage");
  try {
    const days: Record<string, string> = {};
    for (const d of ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]) days[d] = str(f, `h_${d}`);
    await saveFacebookPage(s.ctx, str(f, "establishmentId"), {
      about: str(f, "about"),
      phone: str(f, "phone"),
      website: str(f, "website"),
      email: str(f, "email"),
      hours: pageHoursFrom(days),
    });
  } catch (e) {
    return fail(e);
  }
  return done("Page Facebook mise à jour.");
}

export async function updatePostAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try {
    await updatePost(s.ctx, str(f, "id"), {
      networks: f.getAll("networks").map(String),
      caption: str(f, "caption"),
      scheduledAt: str(f, "scheduledAt"),
    });
  } catch (e) {
    return fail(e);
  }
  return done("Publication modifiée.");
}

export async function approvePostAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try {
    await approvePost(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  return done("Publication validée : elle partira à l'heure prévue dès que l'accès Meta sera actif.");
}

export async function cancelPostAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try {
    await cancelPost(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  return done("Publication annulée.");
}

export async function retryPostAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try {
    await retryPost(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  return done("Nouvel essai programmé.");
}

/** Image PNG dessinée par le navigateur (rendu automatique du calendrier). */
export async function attachImageAction(id: string, f: FormData): Promise<{ ok: boolean; message: string | null }> {
  const s = await requirePage("marketing.manage");
  try {
    const file = f.get("image");
    if (!(file instanceof File)) throw new SocialError("Image absente.");
    await attachPostImage(s.ctx, id, new Uint8Array(await file.arrayBuffer()));
  } catch (e) {
    const r = fail(e);
    return { ok: false, message: r.message };
  }
  refresh();
  return { ok: true, message: null };
}

export async function saveSettingsAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try {
    await saveSocialSettings(s.ctx, str(f, "establishmentId"), {
      networks: f.getAll("networks").map(String),
      requireApproval: on(f, "requireApproval"),
      autoMenu: on(f, "autoMenu"),
      menuTime: str(f, "menuTime"),
      autoEvents: on(f, "autoEvents"),
      eventTime: str(f, "eventTime"),
      closureDaysBefore: str(f, "closureDaysBefore"),
      autoReviews: on(f, "autoReviews"),
      reviewMinRating: str(f, "reviewMinRating"),
      reviewTime: str(f, "reviewTime"),
      hashtags: str(f, "hashtags"),
      maxPostsPerDay: str(f, "maxPostsPerDay") || "2",
      repeatDays: str(f, "repeatDays") || "14",
      autoBestTimes: on(f, "autoBestTimes"),
      ...(f.has("photosPerWeek")
        ? { autoPhotos: on(f, "autoPhotos"), photosPerWeek: str(f, "photosPerWeek"), photoTime: str(f, "photoTime") }
        : await keepPhotos(s.ctx, str(f, "establishmentId"))),
    });
  } catch (e) {
    return fail(e);
  }
  return done("Réglages enregistrés.");
}

/** Les réglages de Ma photothèque ne sont pas sur ce formulaire : ils sont gardés. */
async function keepPhotos(ctx: Parameters<typeof getSocialSettings>[0], id: string) {
  const c = await getSocialSettings(ctx, id);
  return { autoPhotos: c.autoPhotos, photosPerWeek: c.photosPerWeek, photoTime: c.photoTime };
}

export async function connectMetaAction(_p: FormState, f: FormData): Promise<FormState> {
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
    : { status: "error", message: `Jeton enregistré mais refusé par Meta : ${r.error}` };
}

export async function disconnectMetaAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("connect.manage");
  try {
    await disconnectMeta(s.ctx, str(f, "establishmentId"));
  } catch (e) {
    return fail(e);
  }
  return done("Connexion Meta retirée : le jeton est effacé.");
}
