"use server";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { readPushDeviceCookie, requirePage, setPushDeviceCookie, takePushBack } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { NotificationError } from "@/lib/services/core/notification-commun";
import {
  keepPushDevice,
  pushNeedsRenewal,
  removePushSubscription,
  replacePushSubscription,
  saveNativePushSubscription,
} from "@/lib/services/core/notification-appareils";
import { sendTestNotification } from "@/lib/services/core/notification-essai";
import { setNotificationPhone, setPreference } from "@/lib/services/core/notification-preferences";
import { pushKeys } from "@/lib/services/core/notification-envois";
import {
  FeedbackError,
  clearNotifications,
  deleteNotifications,
  markNotificationsRead,
} from "@/lib/services/core/feedback";
import type { FormState } from "@/components/ui/action-form";
import { asBoolean, asForm, asText, asTexts } from "@/lib/web/action-args";

async function guard(fn: () => Promise<string>, path: string): Promise<FormState> {
  try {
    const message = await fn();
    revalidatePath(path);
    return { status: "success", message };
  } catch (e) {
    if (e instanceof NotificationError || e instanceof FeedbackError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    if ((e as { name?: string }).name === "ZodError")
      return { status: "error", message: "Un champ n'a pas pu être lu : rechargez la page, puis recommencez." };
    console.error("[notifications]", e);
    return { status: "error", message: "Erreur technique : rien n'a été modifié. Réessayez dans un instant." };
  }
}

export async function togglePreferenceAction(category: string, channel: string, enabled: boolean): Promise<FormState> {
  enabled = asBoolean(enabled);
  channel = asText(channel);
  category = asText(category);
  const s = await requirePage();
  return guard(async () => {
    await setPreference(s.ctx, { category, channel: channel as "email", enabled });
    revalidatePath("/mon-planning/notifications/reglages");
    return enabled ? "Activé." : "Désactivé.";
  }, "/notifications/preferences");
}

export async function phoneAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage();
  return guard(async () => {
    const p = await setNotificationPhone(s.ctx, String(f.get("phone") ?? "").slice(0, 40));
    return p ? `Numéro enregistré : ${p}.` : "Numéro retiré.";
  }, "/notifications/preferences");
}

export async function testNotificationAction(_p: FormState): Promise<FormState> {
  const s = await requirePage();
  return guard(async () => {
    const r = await sendTestNotification(s.ctx);
    const parts = [
      r.inApp && "cloche",
      r.email && "e-mail (arrive dans la minute)",
      ...r.devices.filter((d) => d.ok).map((d) => d.label),
      r.sms && "SMS simulé",
    ].filter(Boolean);
    const refused = [
      ...r.devices.filter((d) => !d.ok).map((d) => `${d.label} : ${d.error ?? "pas de réponse"}`),
      r.mailError && `E-mail : ${r.mailError}`,
    ].filter((x): x is string => !!x);
    const said = `Essai envoyé : ${parts.join(", ") || "aucun canal actif"}.`;
    return refused.length ? `${said} Non parti : ${refused.join(" ; ").replace(/\.$/, "")}.` : said;
  }, "/notifications/preferences");
}

export async function pushPublicKeyAction(): Promise<string | null> {
  await requirePage();
  return (await pushKeys())?.publicKey ?? null;
}

export async function savePushAction(sub: {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  label: string;
}): Promise<FormState> {
  const s = await requirePage();
  return guard(async () => {
    // Retenu sur ce navigateur : la déconnexion le retire, comme dans les applications des stores (APP-05).
    await setPushDeviceCookie(await replacePushSubscription(s.ctx, sub, await readPushDeviceCookie()));
    return "Cet appareil recevra les notifications.";
  }, "/notifications/preferences");
}

/**
 * Navigateur déjà abonné, à l'ouverture d'ALTAIR (audit 360°, chantier 16) : retiré par la déconnexion de cette personne, il
 * lui est remis. Jamais remis après « Retirer », ni donné à une autre personne connectée sur cet ordinateur.
 * Rend la clé d'envoi quand ce navigateur doit prendre un abonnement neuf : le sien a changé ou s'est éteint tout seul.
 */
export async function keepWebPushAction(
  sub: { endpoint: string; keys: { p256dh: string; auth: string }; label: string } | null,
): Promise<string | null> {
  const s = await requirePage();
  if (s.assistance) return null;
  try {
    const renew = async () =>
      (await pushNeedsRenewal(s.ctx, await readPushDeviceCookie(), sub ? asText(sub.endpoint) : null))
        ? ((await pushKeys())?.publicKey ?? null)
        : null;
    if (!sub) return await renew();
    const id = await keepPushDevice(
      s.ctx,
      { endpoint: asText(sub?.endpoint), keys: sub?.keys, label: asText(sub?.label) },
      await takePushBack(s.user.id),
    );
    if (!id) return await renew();
    await setPushDeviceCookie(id);
  } catch (e) {
    if (!(e instanceof NotificationError) && (e as { name?: string }).name !== "ZodError")
      console.error("[notifications navigateur]", e);
  }
  return null;
}

/**
 * Jeton de notification d'une application des stores (v0.414) : envoyé par l'application à chaque ouverture (le jeton
 * peut changer). L'application est lue dans l'identité du navigateur, jamais dans ce que la page envoie.
 */
export async function saveNativePushAction(input: { platform: string; token: string }): Promise<FormState> {
  const s = await requirePage();
  const app = storeAppFromUserAgent((await headers()).get("user-agent"));
  if (!app) return { status: "error", message: "Seulement depuis une application ALTAIR des stores." };
  try {
    const id = await saveNativePushSubscription(s.ctx, {
      platform: input.platform === "ios" ? "ios" : "android",
      token: String(input.token ?? "").slice(0, 4096),
      app: app.code,
    });
    // Retenu sur ce téléphone : la déconnexion retire ce jeton (APP-05), plus aucune notification du compte quitté.
    await setPushDeviceCookie(id);
    return { status: "success", message: "Ce téléphone recevra les notifications." };
  } catch (e) {
    if (e instanceof NotificationError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    if ((e as { name?: string }).name === "ZodError")
      return {
        status: "error",
        message: "Ce téléphone n'a pas pu être enregistré. Fermez l'application, rouvrez-la, puis réessayez.",
      };
    console.error("[notifications app]", e);
    return { status: "error", message: "Erreur technique : rien n'a été modifié. Réessayez dans un instant." };
  }
}

export async function removePushAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage();
  return guard(async () => {
    await removePushSubscription(s.ctx, String(f.get("id") ?? ""));
    return "Appareil retiré.";
  }, "/notifications/preferences");
}

/** Heure d'affichage de la page, posée par le serveur dans le formulaire ; absente sur une page ouverte avant la mise à jour. */
function shownAt(f: FormData): Date | undefined {
  const at = new Date(String(f.get("vu") ?? ""));
  return Number.isNaN(at.getTime()) ? undefined : at;
}

export async function clearNotificationsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage();
  return guard(async () => {
    const n = await clearNotifications(s.ctx, shownAt(f));
    return n ? `${n} notification${n > 1 ? "s" : ""} supprimée${n > 1 ? "s" : ""}.` : "Rien à supprimer.";
  }, "/notifications");
}

/** Supprime une ligne de la cloche (et ses répétitions du jour). La page n'est pas redessinée : la ligne se retire seule. */
export async function deleteNotificationAction(ids: string[]): Promise<FormState> {
  ids = asTexts(ids);
  const s = await requirePage();
  try {
    const n = await deleteNotifications(s.ctx, ids);
    return { status: "success", message: n ? "Notification supprimée." : "Déjà supprimée." };
  } catch (e) {
    if (e instanceof FeedbackError) return { status: "error", message: e.message };
    console.error("[notifications]", e);
    return { status: "error", message: "Erreur technique : rien n'a été supprimé. Réessayez dans un instant." };
  }
}

/** Lignes affichées à l'écran : marquées comme lues sans redessiner la page (« Pas encore lues » se viderait sous les yeux). */
export async function readNotificationsAction(ids: string[]): Promise<void> {
  ids = asTexts(ids);
  const s = await requirePage();
  await markNotificationsRead(s.ctx, ids.filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 2000));
}

export async function readAllNotificationsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage();
  return guard(async () => {
    await markNotificationsRead(s.ctx, undefined, undefined, shownAt(f));
    return "Tout est marqué comme lu.";
  }, "/notifications");
}
