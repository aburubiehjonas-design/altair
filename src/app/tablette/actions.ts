"use server";
import { redirect } from "next/navigation";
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
import { forgetNativeDevice } from "@/lib/services/core/notification-center";
import {
  TABLET_HOME,
  TABLET_MODES,
  TabletError,
  chooseHaccpPerson,
  pairTablet,
  unpairOwnDevice,
  type TabletMode,
} from "@/lib/services/account/tablets";
import type { FormState } from "@/components/ui/action-form";
import { headers } from "next/headers";
import { storeAppFromUserAgent, storeAppPairingMode } from "@/lib/pwa/store-apps";

/** Appairage : le code tapé sur la tablette. Ferme aussi le compte éventuellement ouvert sur ce navigateur. */
export async function pairAction(_p: FormState, f: FormData): Promise<FormState> {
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
  redirect(TABLET_HOME[paired.mode]);
}

/**
 * « Déconnecter cet appareil » (v0.364) : la tablette ou le téléphone appairé (HACCP, Achats, borne de pointage) quitte son
 * module. Seul l'appairage de ce module est retiré ; les autres modules appairés sur le même téléphone restent ouverts.
 * Retour à l'écran d'appairage, d'où « Se connecter avec un compte » reste possible.
 */
export async function unpairDeviceAction(form: FormData) {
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
  redirect("/tablette?deconnecte=1");
}

/** « Qui enregistre ? » sur la tablette HACCP (audit 60 métiers A-08) : un appui sur un prénom, sans code. */
export async function chooseHaccpPersonAction(f: FormData): Promise<void> {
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
  const back = String(f.get("back") ?? "/haccp");
  redirect(back.startsWith("/haccp") ? back : "/haccp");
}
