"use server";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { requirePage, setPushDeviceCookie } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  NotificationError,
  removePushSubscription,
  resetTemplate,
  saveNativePushSubscription,
  savePushSubscription,
  saveTemplate,
  sendTestNotification,
  setNotificationPhone,
  setPreference,
  pushKeys,
} from "@/lib/services/core/notification-center";
import { clearNotifications } from "@/lib/services/core/feedback";
import type { FormState } from "@/components/ui/action-form";

async function guard(fn: () => Promise<string>, path: string): Promise<FormState> {
  try {
    const message = await fn();
    revalidatePath(path);
    return { status: "success", message };
  } catch (e) {
    if (e instanceof NotificationError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    if ((e as { name?: string }).name === "ZodError") return { status: "error", message: "Données invalides." };
    console.error("[notifications]", e);
    return { status: "error", message: "Erreur technique : rien n'a été modifié." };
  }
}

export async function togglePreferenceAction(category: string, channel: string, enabled: boolean): Promise<FormState> {
  const s = await requirePage();
  return guard(async () => {
    await setPreference(s.ctx, { category, channel: channel as "email", enabled });
    return enabled ? "Activé." : "Désactivé.";
  }, "/notifications/preferences");
}

export async function phoneAction(_p: FormState, f: FormData): Promise<FormState> {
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
      r.email && "e-mail (en file)",
      r.push && `push (${r.push} appareil${r.push > 1 ? "s" : ""})`,
      r.sms && "SMS simulé",
    ].filter(Boolean);
    return `Essai envoyé : ${parts.join(", ") || "aucun canal actif"}.`;
  }, "/notifications/historique");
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
    await savePushSubscription(s.ctx, sub);
    return "Cet appareil recevra les notifications.";
  }, "/notifications/preferences");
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
      return { status: "error", message: "Jeton de notification refusé." };
    console.error("[notifications app]", e);
    return { status: "error", message: "Erreur technique : rien n'a été modifié." };
  }
}

export async function removePushAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage();
  return guard(async () => {
    await removePushSubscription(s.ctx, String(f.get("id") ?? ""));
    return "Appareil retiré.";
  }, "/notifications/preferences");
}

export async function saveTemplateAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage();
  return guard(async () => {
    await saveTemplate(s.ctx, {
      category: String(f.get("category") ?? ""),
      channel: String(f.get("channel") ?? "") as "email",
      subject: String(f.get("subject") ?? ""),
      body: String(f.get("body") ?? ""),
    });
    return "Modèle enregistré.";
  }, "/notifications/modeles");
}

export async function resetTemplateAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage();
  return guard(async () => {
    const ch = String(f.get("channel") ?? "");
    if (ch !== "email" && ch !== "push" && ch !== "sms") throw new NotificationError("Canal inconnu.");
    await resetTemplate(s.ctx, String(f.get("category") ?? ""), ch);
    return "Modèle par défaut rétabli.";
  }, "/notifications/modeles");
}

export async function clearNotificationsAction(_p: FormState): Promise<FormState> {
  const s = await requirePage();
  return guard(async () => {
    const n = await clearNotifications(s.ctx);
    return n ? `${n} notification${n > 1 ? "s" : ""} supprimée${n > 1 ? "s" : ""}.` : "Rien à supprimer.";
  }, "/notifications");
}
