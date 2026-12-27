"use server";
import { redirect, RedirectType } from "next/navigation";
import { cookies } from "next/headers";
import {
  requestMeta,
  clearSessionCookie,
  clearTabletOperatorCookie,
  currentTablet,
  TABLET_OPERATOR_COOKIE,
  readSessionToken,
  setTabletCookie,
  tabletCookieName,
  TABLET_COOKIE,
  takePushDeviceCookie,
} from "@/lib/auth/session";
import { getSession, logout } from "@/lib/services/core/auth";
import { forgetNativeDevice, saveNativePushSubscription } from "@/lib/services/core/notification-appareils";
import { NotificationError } from "@/lib/services/core/notification-commun";
import {
  TABLET_HOME,
  TABLET_MODES,
  TabletError,
  chooseHaccpPerson,
  pairTablet,
  tabletServiceUser,
  unpairOwnDevice,
  type TabletMode,
} from "@/lib/services/account/tablets";
import type { FormState } from "@/components/ui/action-form";
import { headers } from "next/headers";
import { storeAppFromUserAgent, storeAppPairingMode } from "@/lib/pwa/store-apps";
import { asForm } from "@/lib/web/action-args";

/** Appairage : le code tapé sur la tablette. Ferme aussi le compte éventuellement ouvert sur ce navigateur. */
export async function pairAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  let paired: { token: string; mode: TabletMode };
  try {
    // Dans l'application POINTEUSE, COMMANDE ou HACCP, seul un code de son module est accepté (v0.343).
    const expected = storeAppPairingMode(storeAppFromUserAgent((await headers()).get("user-agent")));
    paired = await pairTablet(String(f.get("code") ?? ""), new Date(), undefined, (await requestMeta()).ip, expected);
  } catch (e) {
    if (e instanceof TabletError) return { status: "error", message: e.message };
    console.error("[tablette:appairage]", e);
    return { status: "error", message: "Erreur technique : réessayez dans un instant." };
  }
  // Aucun compte de gérant ne reste ouvert sur la tablette.
  const session = await readSessionToken();
  const pushDevice = await takePushDeviceCookie();
  if (session) {
    // Le téléphone devient un appareil partagé : le jeton de notification du compte fermé est oublié (APP-05).
    const current = pushDevice ? await getSession(session) : null;
    if (current) await forgetNativeDevice(pushDevice!, current.user.id);
    await logout(session);
    await clearSessionCookie();
  }
  await clearTabletOperatorCookie();
  // Un témoin par module : un appairage HACCP ne remplace plus celui d'Achats ou de la borne sur le même téléphone (v0.253).
  await setTabletCookie(paired.token, paired.mode);
  redirect(TABLET_HOME[paired.mode], RedirectType.replace);
}

/**
 * « Déconnecter cet appareil » (v0.364) : la tablette ou le téléphone appairé (HACCP, Achats, borne de pointage) quitte son
 * module. Seul l'appairage de ce module est retiré ; les autres modules appairés sur le même téléphone restent ouverts.
 * Retour à l'écran d'appairage, d'où « Se connecter avec un compte » reste possible.
 */
export async function unpairDeviceAction(form: FormData) {
  form = asForm(form);
  const raw = String(form.get("mode") ?? "");
  const mode = (TABLET_MODES as readonly string[]).includes(raw) ? (raw as TabletMode) : null;
  if (mode) {
    const c = await cookies();
    const own = c.get(tabletCookieName(mode))?.value ?? null;
    const legacy = c.get(TABLET_COOKIE)?.value ?? null;
    if (own) {
      await unpairOwnDevice(own);
      c.delete(tabletCookieName(mode));
    }
    // Ancien témoin unique (appairages d'avant la v0.253) : c'est lui qui ouvrait ce module quand le témoin du module manque.
    if (!own && legacy) {
      await unpairOwnDevice(legacy);
      c.delete(TABLET_COOKIE);
    }
    await clearTabletOperatorCookie();
  }
  redirect("/tablette?deconnecte=1", RedirectType.replace);
}

/** « Qui enregistre ? » sur la tablette HACCP (audit 60 métiers A-08) : un appui sur un prénom, sans code. */
export async function chooseHaccpPersonAction(f: FormData): Promise<void> {
  f = asForm(f);
  const t = await currentTablet();
  if (!t || t.device.mode !== "haccp") return;
  const id = String(f.get("employeeId") ?? "");
  const token = await chooseHaccpPerson(t, id || null).catch((e) => {
    if (e instanceof TabletError) return null;
    throw e;
  });
  const c = await cookies();
  if (token)
    c.set(TABLET_OPERATOR_COOKIE, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 12 * 3600,
    });
  else await clearTabletOperatorCookie();
  // Tour 12 : le témoin modifié suffit à rafraîchir la page ouverte. La redirection la recréait et vidait le formulaire en
  // cours ; elle ne sert plus qu'au bouton touché avant le chargement du JavaScript.
  if ((await headers()).get("next-action")) return;
  const back = String(f.get("back") ?? "/haccp");
  redirect(back.startsWith("/haccp") ? back : "/haccp");
}

/**
 * AP2-11 (audit applis, v0.776) : jeton de notification d'une tablette ou d'un téléphone HACCP appairé (appli HACCP des
 * stores), rangé sous le compte technique de l'appareil (jamais sous la personne choisie dans « Qui enregistre ? »).
 */
export async function saveTabletPushAction(input: { platform: string; token: string }): Promise<FormState> {
  const t = await currentTablet();
  const app = storeAppFromUserAgent((await headers()).get("user-agent"));
  if (!t || t.device.mode !== "haccp" || app?.code !== "haccp")
    return { status: "error", message: "Seulement depuis l'appli ALTAIR - HACCP reliée au restaurant." };
  try {
    const serviceUserId = await tabletServiceUser(t.device.id);
    if (!serviceUserId) return { status: "error", message: "Appareil introuvable : reliez-le à nouveau." };
    await saveNativePushSubscription(
      { ...t.ctx, userId: serviceUserId },
      {
        platform: input.platform === "ios" ? "ios" : "android",
        token: String(input.token ?? "").slice(0, 4096),
        app: "haccp",
        label: `Tablette HACCP · ${t.device.name}`.slice(0, 60),
      },
    );
    return { status: "success", message: "Cet appareil recevra les alertes HACCP." };
  } catch (e) {
    if (e instanceof NotificationError) return { status: "error", message: e.message };
    if ((e as { name?: string }).name === "ZodError")
      return {
        status: "error",
        message: "Cet appareil n'a pas pu être enregistré. Fermez l'application, rouvrez-la, puis réessayez.",
      };
    console.error("[tablette:notifications]", e);
    return { status: "error", message: "Erreur technique : rien n'a été modifié. Réessayez dans un instant." };
  }
}
