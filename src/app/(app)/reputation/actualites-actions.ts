"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { GooglePostError } from "@/lib/services/marketing/google-posts-commun";
import {
  approveGooglePost,
  cancelGooglePost,
  restoreGooglePost,
  createGooglePost,
  getGooglePost,
  publishGooglePostNow,
  removeFromGoogle,
  retryGooglePost,
  updateGooglePost,
  type GooglePostContent,
} from "@/lib/services/marketing/google-posts";
import { correctOnGoogle } from "@/lib/services/marketing/google-posts-en-ligne";
import { regenerateSuggestion } from "@/lib/services/marketing/google-posts-brouillons";
import {
  accessState,
  publishReadiness,
  saveGooglePostSettings,
  setGooglePostAutopublish,
} from "@/lib/services/marketing/google-posts-reglages";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";
import { asForm } from "@/lib/web/action-args";
import { champsInchanges } from "@/lib/web/saisie-fusion";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const on = (f: FormData, k: string) => f.get(k) === "on" || f.get(k) === "1";
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof GooglePostError || e instanceof PermissionDeniedError)
    return { status: "error", message: e.message };
  console.error("[actualités Google]", e instanceof Error ? e.name : "erreur");
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}
const done = (message: string): FormState => {
  revalidatePath("/reputation", "layout");
  return { status: "success", message };
};

function content(f: FormData): GooglePostContent & { scheduledFor: string } {
  return {
    topicType: str(f, "topicType"),
    summary: str(f, "summary"),
    ctaType: str(f, "ctaType"),
    ctaUrl: str(f, "ctaUrl"),
    eventTitle: str(f, "eventTitle"),
    eventStartDate: str(f, "eventStartDate"),
    eventStartTime: str(f, "eventStartTime"),
    eventEndDate: str(f, "eventEndDate"),
    eventEndTime: str(f, "eventEndTime"),
    offerCoupon: str(f, "offerCoupon"),
    offerUrl: str(f, "offerUrl"),
    offerTerms: str(f, "offerTerms"),
    scheduledFor: str(f, "scheduledFor"),
  };
}

export async function saveGooglePostSettingsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  let r: Awaited<ReturnType<typeof saveGooglePostSettings>>;
  // Seulement ce qui a été touché : les réglages qu'une autre personne vient de changer restent.
  f.set("jours", f.getAll("weekdays").map(String).sort().join(","));
  const same = new Set([...champsInchanges(f)].map((k) => (k === "jours" ? "weekdays" : k)));
  try {
    r = await saveGooglePostSettings(
      s.ctx,
      str(f, "establishmentId"),
      {
        enabled: on(f, "enabled"),
        scheduleMode: str(f, "scheduleMode") as "weekdays",
        weekdays: f.getAll("weekdays").map(String) as unknown as number[],
        perWeek: str(f, "perWeek") as unknown as number,
        postTime: str(f, "postTime"),
        leadHours: str(f, "leadHours") as unknown as number,
        srcMenu: false, // Studio retiré (audit Marketing MK-05) : source sans contenu
        srcEvents: false,
        srcHours: on(f, "srcHours"),
        srcBestSellers: on(f, "srcBestSellers"),
        srcSeasonal: on(f, "srcSeasonal"),
        srcReviews: on(f, "srcReviews"),
        srcPhotos: on(f, "srcPhotos"),
        reviewMinRating: str(f, "reviewMinRating") as unknown as number,
        defaultCtaType: str(f, "defaultCtaType"),
        defaultCtaUrl: str(f, "defaultCtaUrl"),
        language: (str(f, "language") || "fr") as "fr",
      },
      undefined,
      undefined,
      same,
    );
  } catch (e) {
    return fail(e);
  }
  const extra = [
    r.cancelled
      ? `${pluriel(r.cancelled, "actualité hors du nouveau rythme annulée", "actualités hors du nouveau rythme annulées")}`
      : "",
    r.backToDraft ? `${pluriel(r.backToDraft, "actualité automatique remise")} à valider` : "",
  ]
    .filter(Boolean)
    .join(" ; ");
  return done(`Réglages des actualités enregistrés.${extra ? ` ${extra}.` : ""}`);
}

export async function setGooglePostAutopublishAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  const enable = str(f, "on") === "1";
  try {
    const r = await setGooglePostAutopublish(s.ctx, str(f, "establishmentId"), enable, str(f, "confirmation"));
    return done(
      enable
        ? "Publication automatique activée : les actualités préparées partiront à leur heure (mot interdit : jamais publiées)."
        : `Publication automatique désactivée.${r.reverted ? ` ${pluriel(r.reverted, "actualité planifiée repassée")} « à valider ».` : ""}`,
    );
  } catch (e) {
    return fail(e);
  }
}

export async function createGooglePostAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  let id: string;
  try {
    id = await createGooglePost(s.ctx, str(f, "establishmentId"), { ...content(f), photoId: str(f, "mediaIds") });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/reputation", "layout");
  redirect(`/reputation/actualites/${id}?ok=1`);
}

const PASSAGE = "dans 15 minutes au plus, entre 8 h et 22 h";
const SOON = `son heure est passée, elle part ${PASSAGE}.`;
/** Message de départ, ou la vraie raison de l'attente : l'arrêt d'urgence et une fiche non choisie étaient tus. */
async function depart(ctx: AccessContext, id: string, fait: string, part: string): Promise<FormState> {
  let ready;
  try {
    ready = publishReadiness(await accessState(ctx.organizationId, (await getGooglePost(ctx, id)).establishmentId));
  } catch (e) {
    return fail(e);
  }
  return done(ready.ready ? `${fait} : ${part}` : `${fait}, en attente. ${ready.text}`);
}

export async function updateGooglePostAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  try {
    // Page ouverte avant le choix de la photo : le champ manque, la photo ne bouge pas.
    const photo = f.has("photo") ? { photoId: str(f, "mediaIds") } : {};
    await updateGooglePost(s.ctx, str(f, "id"), { ...content(f), ...photo }, undefined, undefined, str(f, "vue"));
    const p = await getGooglePost(s.ctx, str(f, "id"));
    // Refusée par Google puis corrigée : elle repart, tout de suite si son heure est passée (C04-379).
    if (p.status === "planifie" && p.scheduledFor.getTime() < Date.now())
      return await depart(s.ctx, p.id, "Actualité modifiée", SOON);
  } catch (e) {
    return fail(e);
  }
  return done("Actualité modifiée.");
}

export async function approveGooglePostAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  let late = false;
  try {
    late = (await getGooglePost(s.ctx, str(f, "id"))).scheduledFor.getTime() < Date.now();
    await approveGooglePost(s.ctx, str(f, "id"), undefined, undefined, str(f, "vue"));
  } catch (e) {
    return fail(e);
  }
  return depart(s.ctx, str(f, "id"), "Actualité validée", late ? SOON : "elle partira à son heure.");
}

export async function cancelGooglePostAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  try {
    const { peutEtre } = await cancelGooglePost(s.ctx, str(f, "id"));
    return done(
      peutEtre
        ? "Actualité annulée : plus aucun essai ne partira. Vérifiez sur votre fiche Google : un essai précédent a pu y arriver."
        : "Actualité annulée : rien ne sera publié.",
    );
  } catch (e) {
    return fail(e);
  }
}

export async function restoreGooglePostAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  try {
    await restoreGooglePost(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  return done("Actualité remise : validez-la pour qu'elle parte.");
}

export async function retryGooglePostAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  try {
    await retryGooglePost(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  return depart(s.ctx, str(f, "id"), "Nouvel essai prévu", `${PASSAGE}.`);
}

export async function publishGooglePostNowAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  try {
    await publishGooglePostNow(s.ctx, str(f, "id"), undefined, undefined, str(f, "vue"));
  } catch (e) {
    return fail(e);
  }
  return depart(s.ctx, str(f, "id"), "Publication prévue", `${PASSAGE}.`);
}

export async function regenerateGooglePostAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  try {
    const r = await regenerateSuggestion(s.ctx, str(f, "id"), undefined, undefined, str(f, "vue"));
    return done(
      r.blocked.length
        ? `Nouveau texte bloqué : mot interdit (« ${r.blocked[0]} »).`
        : r.generator === "ia"
          ? "Nouveau texte proposé par l'IA."
          : "Autre texte proposé par ALTAIR.",
    );
  } catch (e) {
    return fail(e);
  }
}

/** Texte d'une actualité déjà sur Google. */
export async function correctOnGoogleAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  try {
    const changed = await correctOnGoogle(s.ctx, str(f, "id"), str(f, "summary"), str(f, "vue"));
    return done(changed ? "Texte corrigé sur Google." : "Rien à changer : c'est déjà le texte en ligne.");
  } catch (e) {
    return fail(e);
  }
}

export async function removeFromGoogleAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  try {
    await removeFromGoogle(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  return done("Actualité retirée de Google.");
}
