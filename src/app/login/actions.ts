"use server";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { after } from "next/server";
import { z } from "zod";
import { getSession, login, logout } from "@/lib/services/core/auth";
import { forgetNativeDevice } from "@/lib/services/core/notification-appareils";
import { endAssistance } from "@/lib/services/platform/platform-admin";
import { completeMfaLogin } from "@/lib/services/account/account";
import { SUSPENDED_MESSAGE } from "@/lib/services/platform/platform";
import {
  clearAdminReturnCookie,
  readAdminReturnToken,
  clearMfaCookie,
  clearSessionCookie,
  readDeviceToken,
  readMfaToken,
  readSessionToken,
  requestMeta,
  requestPath,
  setDeviceCookie,
  setMfaCookie,
  oublierAppareilRetire,
  setSessionCookie,
  setPushBackCookie,
  takePushDeviceCookie,
} from "@/lib/auth/session";
import { linkSessionDevice, noteLoginDevice } from "@/lib/services/account/login-devices";
import { alertAccountTargeted, alertPlatformBurst } from "@/lib/services/account/security-alerts";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { loginAfterLogout, logoutDestination, safeReturnPath } from "@/lib/auth/return-path";
import { directReturn } from "@/lib/notify/company-link";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { moduleAppForPath } from "@/lib/pwa/module-apps";
import { asForm } from "@/lib/web/action-args";
import { withoutTenant } from "@/lib/db/tenant";

/** Connexion réussie : appareil reconnu ou appris, alerte si l'appareil est nouveau (jamais bloquant pour la connexion). */
async function checkDevice(userId: string, sessionToken: string) {
  try {
    const d = await noteLoginDevice(userId, await readDeviceToken(), await requestMeta());
    await setDeviceCookie(d.token);
    await linkSessionDevice(sessionToken, d.deviceId);
    if (d.mailOrganizationId) deliverAfterResponse(d.mailOrganizationId);
  } catch (e) {
    console.error("[auth] contrôle de l'appareil", e);
  }
}

/** Alertes de sécurité après un refus (S-02, S-10) : jamais bloquantes pour la réponse. */
async function sendLoginAlerts(a: { accountUserId: string | null; burst: boolean }) {
  try {
    if (a.accountUserId) {
      const org = await alertAccountTargeted(a.accountUserId);
      if (org) deliverAfterResponse(org);
    }
    if (a.burst) {
      const org = await alertPlatformBurst();
      if (org) deliverAfterResponse(org);
    }
  } catch (e) {
    console.error("[auth] alerte de sécurité", e);
  }
}

const LOGIN_REFUSED_MESSAGE =
  "Identifiant ou mot de passe incorrect, ou trop d'essais. Réessayez plus tard, ou choisissez un nouveau mot de passe avec «\u00a0Mot de passe oublié\u00a0».";
export type LoginState = { error: string | null; email: string; unverified?: boolean };

// Identifiant (v0.303) : l'adresse e-mail, ou le nom d'utilisateur choisi dans Mon compte.
const schema = z.object({
  email: z
    .string()
    .trim()
    .min(1, "E-mail ou nom d'utilisateur obligatoire")
    .max(200)
    .refine(
      (v) => (v.includes("@") ? z.string().email().safeParse(v).success : /^[A-Za-z0-9][A-Za-z0-9._-]{2,29}$/.test(v)),
      "E-mail ou nom d'utilisateur invalide",
    ),
  password: z.string().min(1, "Mot de passe obligatoire").max(256),
});

export async function loginAction(_prev: LoginState, form: FormData): Promise<LoginState> {
  form = asForm(form);
  const parsed = schema.safeParse({ email: form.get("email"), password: form.get("password") });
  const email = String(form.get("email") ?? "");
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Saisie invalide", email };
  // Appareil appairé (v0.267) : un compte peut s'y connecter pour une autre application (Mon planning, Commandes…) ;
  // les pages du module de l'appareil restent celles de l'appareil.
  let result;
  try {
    result = await login(parsed.data.email, parsed.data.password, {
      ...(await requestMeta()),
      deviceToken: await readDeviceToken(),
    });
  } catch (e) {
    console.error("[auth] échec technique de connexion", e);
    return { error: "Service d'authentification indisponible. Réessayez dans un instant.", email };
  }
  if (!result.ok) {
    // Après la réponse, qui reste la même pour tous (C13-197).
    const { alert } = result;
    if (alert) after(() => withoutTenant(() => sendLoginAlerts(alert)));
    // Enlisement : la réponse arrive d'autant plus tard que les échecs récents sont nombreux (test d'intrusion 17/12).
    if (result.delayMs) await new Promise((r) => setTimeout(r, result.delayMs));
    // Même message pour un mauvais mot de passe, un compte verrouillé ou protégé et une connexion bloquée : un script ne
    // peut ni reconnaître l'état ni déduire les seuils (retour du test d'intrusion du 17/12/2026).
    const refused = LOGIN_REFUSED_MESSAGE;
    const msg = {
      invalid: refused,
      locked: refused,
      protected: refused,
      disabled: "Ce compte est désactivé.",
      throttled: refused,
      unverified: "Adresse e-mail pas encore confirmée : ouvrez le lien reçu par e-mail après l'inscription.",
      suspended: SUSPENDED_MESSAGE,
    }[result.reason];
    return { error: msg, email, unverified: result.reason === "unverified" };
  }
  if (result.ok === "mfa") {
    await setMfaCookie(result.challengeToken, result.expiresAt);
    redirect("/login/verification");
  }
  await setSessionCookie(result.token, result.expiresAt);
  await oublierAppareilRetire();
  await checkDevice(result.userId, result.token);
  // Retour à la page demandée (icône d'un module sur l'écran d'accueil), sinon l'accueil ; dans une application des stores,
  // la page de départ de son module (jamais « / », qui n'appartient à aucune application).
  const storeApp = storeAppFromUserAgent((await headers()).get("user-agent"));
  redirect(directReturn(safeReturnPath(form.get("suite"))) ?? storeApp?.startUrl ?? "/");
}

export type MfaState = { error: string | null };
const codeSchema = z.string().trim().min(6, "Saisissez le code à 6 chiffres ou un code de secours.").max(20);

export async function verifyMfaAction(_prev: MfaState, form: FormData): Promise<MfaState> {
  form = asForm(form);
  const token = await readMfaToken();
  if (!token) redirect("/login?expire=1");
  const parsed = codeSchema.safeParse(form.get("code"));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Code invalide" };
  let r;
  try {
    r = await completeMfaLogin(token, parsed.data, await requestMeta());
  } catch (e) {
    console.error("[auth] échec technique de vérification 2FA", e);
    return { error: "Service d'authentification indisponible. Réessayez dans un instant." };
  }
  if (!r.ok) {
    if (r.reason === "expired") {
      await clearMfaCookie();
      redirect("/login?expire=1");
    }
    if (r.reason === "throttled") return { error: "Code refusé. Réessayez plus tard." };
    const left = r.attemptsLeft ?? 1;
    return {
      error: `Code incorrect. ${left > 1 ? `Encore ${left} essais` : "Dernier essai"} avant de vous reconnecter.`,
    };
  }
  await clearMfaCookie();
  await setSessionCookie(r.token, r.expiresAt);
  await oublierAppareilRetire();
  await checkDevice(r.userId, r.token);
  redirect(
    r.usedRecoveryCode
      ? "/profil?secours=1"
      : (storeAppFromUserAgent((await headers()).get("user-agent"))?.startUrl ?? "/"),
  );
}

export async function cancelMfaAction() {
  await clearMfaCookie();
  redirect("/login");
}

/**
 * Déconnexion. Pendant une assistance de l'administrateur ALTAIR (bouton « Quitter » du bandeau), la session sur le compte
 * du client est fermée (journalisée) et l'administrateur retrouve sa propre session, sur la console.
 * Sinon : retour à la page d'accueil du site dans le navigateur, ou à la connexion du module dans une application
 * installée (champ « installe » rempli par <InstalledAppField />).
 */
export async function logoutAction(form?: FormData) {
  const token = await readSessionToken();
  // Téléphone qui quitte le compte : plus aucune notification de ce compte (APP-05).
  const pushDevice = await takePushDeviceCookie();
  if (token && pushDevice) {
    const current = await getSession(token);
    if (current && (await forgetNativeDevice(pushDevice, current.user.id))) await setPushBackCookie(current.user.id);
  }
  if (token) {
    const admin = await endAssistance(token, { ip: (await requestMeta()).ip });
    if (admin) {
      const back = await readAdminReturnToken();
      await clearAdminReturnCookie();
      const own = back ? await getSession(back) : null;
      if (own && own.user.id === admin && !own.session.impersonatorUserId) {
        await setSessionCookie(back!, own.session.expiresAt);
        redirect("/plateforme");
      }
    } else await logout(token);
  }
  await clearAdminReturnCookie();
  await clearSessionCookie();
  // Application de module installée (icône HACCP, Mon planning…) : la connexion suivante y ramène.
  // Application des stores (« ALTAIR - HACCP »…, v0.364) : toujours sa propre connexion, jamais le site public.
  const storeApp = storeAppFromUserAgent((await headers()).get("user-agent"));
  if (storeApp) redirect(loginAfterLogout(storeApp.startUrl));
  const app = moduleAppForPath(await requestPath());
  redirect(logoutDestination(app?.startUrl ?? null, form?.get("installe") === "1"));
}
