"use server";
import { champsInchanges } from "@/lib/web/saisie-fusion";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { type AccessContext, PermissionDeniedError } from "@/lib/auth/permissions";
import { GoogleError, setEstablishmentLocation, syncGoogleReviews } from "@/lib/services/marketing/google-business";
import { AUTOPUBLISH_CONFIRMATION } from "@/lib/google/publishing";
import { saveAutopublish } from "@/lib/services/marketing/review-autopublish";
import {
  AUTO_REPLY_DELAY_MINUTES,
  AutopublishError,
  LEVEL_KEYS,
  NEVER_AUTO_LEVELS,
} from "@/lib/services/marketing/avis-auto-commun";
import {
  cancelScheduledReply,
  editScheduledReply,
  publishNow,
  publishReply,
  removePublishedReply,
  replyHold,
} from "@/lib/services/marketing/avis-auto-actions";
import { correctPublishedReplies, replyToOldReviews } from "@/lib/services/marketing/avis-auto-anciens";
import { stopBulkReplies } from "@/lib/services/marketing/avis-auto-arret";
import { ReputationPolicyError, saveReplyTexts } from "@/lib/services/marketing/reputation-policy";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";
import { asForm } from "@/lib/web/action-args";
import { premierDuMois } from "@/lib/format/premier-du-mois";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (
    e instanceof GoogleError ||
    e instanceof AutopublishError ||
    e instanceof ReputationPolicyError ||
    e instanceof PermissionDeniedError
  )
    return { status: "error", message: e.message };
  console.error("[google]", e instanceof Error ? e.name : "erreur");
  return { status: "error", message: "Erreur technique : rien n'a été modifié. Réessayez dans un instant." };
}
/** Réponse bien enregistrée, mais retenue (arrêt d'urgence, connexion coupée) : la raison remplace l'heure de départ promise. */
async function parti(ctx: AccessContext, message: string, enregistre = "Réponse enregistrée."): Promise<FormState> {
  const hold = await replyHold(ctx);
  return { status: "success", message: hold ? `${enregistre} ${hold.text}` : message };
}
const refresh = () => revalidatePath("/reputation", "layout");

export async function setLocationAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("connect.manage");
  const loc = str(f, "location");
  try {
    const r = await setEstablishmentLocation(s.ctx, str(f, "establishmentId"), loc || null);
    refresh();
    // Retirer la fiche emporte aussi ses avis : seul le changement de fiche le disait.
    const avis = r.reviewsDeleted
      ? ` ${pluriel(r.reviewsDeleted, "avis de l'ancienne fiche retiré", "avis de l'ancienne fiche retirés")}.`
      : "";
    return { status: "success", message: `Établissement Google ${loc ? "relié" : "délié"}.${avis}` };
  } catch (e) {
    return fail(e);
  }
}

export async function syncNowAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  try {
    const r = await syncGoogleReviews(s.ctx, str(f, "establishmentId"));
    refresh();
    if (r.error) return { status: "error", message: r.error };
    return {
      status: "success",
      message: `${pluriel(r.added, "nouvel", "nouveaux")} avis, ${r.updated} mis à jour, ${pluriel(r.linked, "rattaché")}${r.scheduled ? `, ${pluriel(r.scheduled, "réponse prévue")}` : ""}${r.blocked ? `, ${pluriel(r.blocked, "bloquée")}` : ""}.`,
    };
  } catch (e) {
    return fail(e);
  }
}

export async function editScheduledAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  try {
    await editScheduledReply(s.ctx, str(f, "id"), str(f, "text"), undefined, undefined, str(f, "vue"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return parti(s.ctx, "Réponse enregistrée : elle part à l'heure indiquée, entre 8 h et 22 h.");
}

export async function cancelScheduledAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  try {
    await cancelScheduledReply(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return {
    status: "success",
    message: "Publication annulée : rien ne partira sur Google. Votre texte reste sur cette page.",
  };
}

export async function publishNowAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  try {
    await publishNow(s.ctx, str(f, "id"), undefined, undefined, str(f, "vue"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return parti(s.ctx, "Publication dans la minute, entre 8 h et 22 h.");
}

/** « Publier sur Google » : la réponse relue par une personne part sur la fiche (K-224). Envoi public, confirmé à l'écran. */
export async function publishReplyAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  try {
    await publishReply(s.ctx, str(f, "id"), str(f, "reply"), undefined, undefined, str(f, "replaces") || null);
  } catch (e) {
    return fail(e);
  }
  refresh();
  return parti(s.ctx, "Réponse en cours d'envoi : sur Google dans la minute, entre 8 h et 22 h.");
}

/** Retire de Google la réponse en ligne : l'avis redevient « à répondre ». */
export async function removeReplyAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  try {
    await removePublishedReply(s.ctx, str(f, "id"), str(f, "shown"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: "Réponse retirée de Google. Votre texte reste sur cette page." };
}

/** Heure de fin annoncée, avec le jour quand l'envoi reprend le lendemain. */
const parisEnd = (d: Date) => {
  const f = (o: Intl.DateTimeFormatOptions, x: Date = d) =>
    new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", ...o }).format(x);
  const time = f({ hour: "2-digit", minute: "2-digit" }).replace(":", " h ");
  return f({ dateStyle: "short" }) === f({ dateStyle: "short" }, new Date())
    ? time
    : `${time} le ${premierDuMois(f({ day: "numeric", month: "long" }))}`;
};

/**
 * Règles de réponses simplifiées (v0.329) : les 5 réponses (5 ★ à 1 ★) et une case « Publier toute seule » par note
 * (v0.611.4, audit Marketing MKX-02 : une seule case publiait aussi les avis 1-2 ★). Avis 1-2 ★ : case à part, décochée par
 * défaut, que le porteur coche lui-même (v0.698.0, demande de Jonas du 20/12/2026).
 * Case cochée = chaque nouvel avis Google de cette note reçoit sa réponse personnalisée 1 h après son arrivée (8 h à 22 h).
 */
export async function saveReplyRulesAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  const establishmentId = str(f, "establishmentId");
  const on = (k: string) => f.get(`auto_${k}`) === "on";
  const was = (k: string) => f.get(`autoWas_${k}`) === "on";
  const any = LEVEL_KEYS.some(on);
  const touched = LEVEL_KEYS.filter((k) => on(k) !== was(k));
  let enabled: string[] = [];
  try {
    // Seulement les réponses touchées : celles qu'une autre personne vient de changer restent (C07-049).
    const same = champsInchanges(f);
    const changed = LEVEL_KEYS.filter((k) => !same.has(`text_${k}`));
    if (changed.length)
      await saveReplyTexts(s.ctx, establishmentId, Object.fromEntries(changed.map((k) => [k, str(f, `text_${k}`)])));
  } catch (e) {
    return fail(e);
  }
  refresh();
  // Cases seulement si l'une change (ou pour remettre le délai d'1 h quand une reste cochée).
  if (any || LEVEL_KEYS.some(was)) {
    try {
      const levels = Object.fromEntries(
        LEVEL_KEYS.map((k) => [k, { enabled: on(k), delayMinutes: AUTO_REPLY_DELAY_MINUTES }]),
      );
      // La phrase de confirmation ne vaut que pour une case cochée ici, jamais pour une note coupée entre-temps.
      const r = await saveAutopublish(s.ctx, establishmentId, {
        levels,
        confirmation: touched.some(on) ? AUTOPUBLISH_CONFIRMATION : "",
        touched,
      });
      enabled = LEVEL_KEYS.filter((k) => r.enabled.includes(Number(k)));
    } catch (e) {
      const r = fail(e);
      return {
        status: "error",
        message: `Réponses enregistrées, mais la publication toute seule n'a pas pu changer : ${r.message}`,
      };
    }
    refresh();
  }
  const negative = NEVER_AUTO_LEVELS.filter((k) => !enabled.includes(k)).sort();
  if (!enabled.length) return { status: "success", message: "Réponses enregistrées. Rien n'est publié tout seul." };
  return parti(
    s.ctx,
    `Réponses enregistrées. Publiées toutes seules 1 heure après l'avis : ${enabled.join(", ")} ★. Les avis ${negative.length ? `${negative.join(" et ")} ★, ` : ""}sensibles vous attendent. Un client étranger reçoit sa réponse dans sa langue.`,
    "Réponses enregistrées.",
  );
}

/** « Répondre à tous les anciens avis » (v0.329) : depuis la v0.611.4, après l'aperçu /reputation/anciens-avis. */
export async function replyToOldReviewsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  try {
    const r = await replyToOldReviews(s.ctx, str(f, "establishmentId"));
    refresh();
    const plural = r.scheduled > 1 ? "s" : "";
    const suite = `${r.blocked ? ` ${pluriel(r.blocked, "réponse")} à relire (filtre « À répondre »).` : ""}${r.remaining ? ` Il reste ${pluriel(r.remaining, "ancien avis", "anciens avis")} : relisez-les ci-dessous, puis recommencez.` : ""}`;
    return parti(
      s.ctx,
      `${r.scheduled} réponse${plural} en cours d'envoi sur Google (40 par minute, de 8 h à 22 h${r.scheduled > 40 ? `, fin vers ${parisEnd(r.until)}` : ""}).${suite}`,
      `${pluriel(r.scheduled, "réponse enregistrée", "réponses enregistrées")}.${suite}`,
    );
  } catch (e) {
    return fail(e);
  }
}

/** « Arrêter l'envoi » d'un envoi groupé, anciens avis ou corrections (C04-429). */
export async function stopBulkRepliesAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  const corrections = str(f, "quoi") === "corrections";
  try {
    const { stopped: n } = await stopBulkReplies(
      s.ctx,
      str(f, "establishmentId"),
      corrections ? "corrections" : "anciens",
    );
    refresh();
    const suite = corrections
      ? "L'ancienne réponse reste en ligne."
      : `${n > 1 ? "Ces avis sont" : "Cet avis est"} de nouveau sans réponse.`;
    return {
      status: "success",
      message: `Envoi arrêté : ${pluriel(n, "réponse")} ne ${n > 1 ? "partiront" : "partira"} pas sur Google. ${suite}`,
    };
  } catch (e) {
    return fail(e);
  }
}

/** « Corriger ces réponses sur Google » (v0.611.4) : remplace les réponses publiées avec « @[Prénom] ». Envoi public. */
export async function correctPublishedRepliesAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  try {
    const r = await correctPublishedReplies(s.ctx, str(f, "establishmentId"));
    refresh();
    revalidatePath("/reputation/reponses");
    return parti(
      s.ctx,
      `${pluriel(r.scheduled, "réponse corrigée")} en cours d'envoi sur Google (40 par minute, de 8 h à 22 h${r.scheduled > 40 ? `, fin vers ${parisEnd(r.until)}` : ""}).`,
      `${pluriel(r.scheduled, "réponse corrigée")}.`,
    );
  } catch (e) {
    return fail(e);
  }
}
