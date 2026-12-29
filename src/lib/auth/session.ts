import { clientIpFrom } from "@/lib/web/request-ip";
import "server-only";
import { isPlanningOnly } from "@/lib/team/access-parts";
import { PHONE_PUNCH, PLANNING_APP, planningOnlyPath } from "@/lib/team/planning-only";
import { loginUrlFor } from "./return-path";
import { pageReturnPath } from "@/lib/notify/company-link";
import { moduleAppForPath } from "@/lib/pwa/module-apps";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { pathHidden, viewOf } from "@/lib/modules/packs";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getSession } from "@/lib/services/core/auth";
import { loadAccessContext, listUserOrganizations } from "@/lib/services/core/access";
import { getOrganization } from "@/lib/services/account/structure";
import { droitManquant, premierePageAchats } from "@/lib/auth/droits-des-pages";
import { hasPermission, mfaSetupRequired, type AccessContext, type Permission } from "./permissions";
import { encryptionAvailable } from "./secret-box";
import {
  TABLET_HOME,
  TABLET_MODES,
  isTabletRoot,
  tabletOwnsPath,
  loadTabletSession,
  tabletAllowedPath,
  tabletTokenOrder,
  haccpPeople,
  type TabletMode,
  type TabletSession,
} from "@/lib/services/account/tablets";
import { bindTenant } from "@/lib/db/tenant";
import { SEARCH_HEADER, verifiedPath } from "./trusted-path";
import { isSensitive, recordSensitiveView } from "@/lib/services/compliance/sensitive-views";
import { assistanceAdmin, type PlatformAccess } from "@/lib/services/platform/platform";
import { markAssistanceRequest } from "@/lib/web/request-meta";
import { accountBillingState } from "@/lib/services/billing/accounts";
import { type BillingState } from "@/lib/billing/state";
import { todayParis } from "@/lib/web/scope";
import { VEILLE_COOKIE } from "@/lib/haccp/ecran-a-jour";
import { REFUS_PRENOM, noteRefusal } from "@/lib/actions/refusal";

const PROD = process.env.NODE_ENV === "production";
export const SESSION_COOKIE = PROD ? "__Host-altair_session" : "altair_session";

export async function setSessionCookie(token: string, expiresAt: Date) {
  // Application des stores (AP-05) : la session se prolonge à l'usage côté serveur, le témoin dure donc le maximum
  // permis (400 jours) ; c'est la date en base qui fait foi.
  const app = storeAppFromUserAgent((await headers()).get("user-agent"));
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: PROD,
    sameSite: "lax",
    path: "/",
    expires: app ? new Date(Math.max(expiresAt.getTime(), Date.now() + 400 * 86_400_000)) : expiresAt,
  });
}
export async function clearSessionCookie() {
  (await cookies()).delete(SESSION_COOKIE);
}
/* Assistance de l'administrateur ALTAIR : sa propre session, gardée à part le temps d'être connecté sur le compte d'un client. */
const RETURN_COOKIE = PROD ? "__Host-altair_admin_return" : "altair_admin_return";
export async function setAdminReturnCookie(token: string, expiresAt: Date) {
  (await cookies()).set(RETURN_COOKIE, token, {
    httpOnly: true,
    secure: PROD,
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}
export async function readAdminReturnToken() {
  return (await cookies()).get(RETURN_COOKIE)?.value ?? null;
}
export async function clearAdminReturnCookie() {
  (await cookies()).delete(RETURN_COOKIE);
}
const MFA_COOKIE = PROD ? "__Host-altair_mfa" : "altair_mfa";
export async function setMfaCookie(token: string, expiresAt: Date) {
  (await cookies()).set(MFA_COOKIE, token, {
    httpOnly: true,
    secure: PROD,
    sameSite: "strict",
    path: "/",
    expires: expiresAt,
  });
}
export async function clearMfaCookie() {
  (await cookies()).delete(MFA_COOKIE);
}
export async function readMfaToken() {
  return (await cookies()).get(MFA_COOKIE)?.value ?? null;
}
export async function readSessionToken() {
  return (await cookies()).get(SESSION_COOKIE)?.value ?? null;
}
export async function requestMeta() {
  const h = await headers();
  return { ip: clientIpFrom(h.get("x-forwarded-for")) ?? null, userAgent: h.get("user-agent") };
}

/* Appareil connu du compte (alerte de connexion depuis un nouvel appareil, ADR-181) : jeton aléatoire, empreinte seule en base. */
export const DEVICE_COOKIE = PROD ? "__Host-altair_device" : "altair_device";
export async function readDeviceToken() {
  return (await cookies()).get(DEVICE_COOKIE)?.value ?? null;
}
export async function setDeviceCookie(token: string) {
  // 400 jours : durée maximale acceptée par les navigateurs ; renouvelée à chaque connexion.
  (await cookies()).set(DEVICE_COOKIE, token, {
    httpOnly: true,
    secure: PROD,
    sameSite: "lax",
    path: "/",
    maxAge: 400 * 86400,
  });
}

/* Jeton de notification de l'application des stores enregistré par ce téléphone (APP-05) : oublié à la déconnexion. */
const PUSH_DEVICE_COOKIE = PROD ? "__Host-altair_push_device" : "altair_push_device";
export async function setPushDeviceCookie(id: string) {
  // Inchangé : ne rien écrire, un témoin posé par une action fait redessiner toute la page.
  if ((await cookies()).get(PUSH_DEVICE_COOKIE)?.value === id) return;
  (await cookies()).set(PUSH_DEVICE_COOKIE, id, {
    httpOnly: true,
    secure: PROD,
    sameSite: "lax",
    path: "/",
    maxAge: 400 * 86400,
  });
}
/** Identifiant du jeton de ce téléphone, sans l'effacer (« Déconnecter mes autres appareils » garde celui-ci). */
export async function readPushDeviceCookie(): Promise<string | null> {
  return (await cookies()).get(PUSH_DEVICE_COOKIE)?.value ?? null;
}
/** Lit puis efface le témoin : rend l'identifiant du jeton à oublier, ou null. */
export async function takePushDeviceCookie(): Promise<string | null> {
  const c = await cookies();
  const v = c.get(PUSH_DEVICE_COOKIE)?.value ?? null;
  if (v) c.delete(PUSH_DEVICE_COOKIE);
  return v;
}

/* Navigateur retiré par la déconnexion (v0.901) : la personne dont il était l'appareil, pour le lui remettre à sa prochaine
   connexion. Le bouton « Retirer » n'en laisse pas : un appareil retiré à la main ne revient jamais tout seul. */
const PUSH_BACK_COOKIE = PROD ? "__Host-altair_push_back" : "altair_push_back";
export async function setPushBackCookie(userId: string) {
  (await cookies()).set(PUSH_BACK_COOKIE, userId, {
    httpOnly: true,
    secure: PROD,
    sameSite: "lax",
    path: "/",
    maxAge: 90 * 86400,
  });
}
/** Vrai une seule fois si la déconnexion de cette personne a retiré ce navigateur. */
export async function takePushBack(userId: string): Promise<boolean> {
  const c = await cookies();
  if (c.get(PUSH_BACK_COOKIE)?.value !== userId) return false;
  c.delete(PUSH_BACK_COOKIE);
  return true;
}

/* Tablette appairée (borne de pointage, tablette HACCP) : jeton longue durée, et jeton court du salarié identifié par PIN. */
export const TABLET_COOKIE = PROD ? "__Host-altair_tablet" : "altair_tablet";
export const TABLET_OPERATOR_COOKIE = PROD ? "__Host-altair_tablet_op" : "altair_tablet_op";
/**
 * Un témoin par module (v0.253) : un même téléphone peut être appairé à la fois en HACCP, en Achats et en pointeuse,
 * chaque icône de l'écran d'accueil s'ouvrant sur son module. Le témoin sans suffixe (appairages d'avant) reste lu.
 */
export const tabletCookieName = (mode: TabletMode) => `${TABLET_COOKIE}_${mode}`;
export async function setTabletCookie(token: string, mode: TabletMode) {
  // 400 jours : durée maximale acceptée par les navigateurs ; la tablette est retirée depuis l'administration.
  (await cookies()).set(tabletCookieName(mode), token, {
    httpOnly: true,
    secure: PROD,
    sameSite: "lax",
    path: "/",
    maxAge: 400 * 86400,
  });
}
export async function clearTabletOperatorCookie() {
  (await cookies()).delete(TABLET_OPERATOR_COOKIE);
}

/** Module d'un appareil qui n'est plus appairé (témoin encore là, refusé par la base) ; null si un compte était ouvert ici. */
async function modeAppareilRetire(path: string): Promise<TabletMode | null> {
  if (await readSessionToken()) return null;
  const c = await cookies();
  return TABLET_MODES.find((m) => c.has(tabletCookieName(m)) && tabletOwnsPath(m, path)) ?? null;
}
/** Connexion avec un compte : les témoins d'un appareil retiré ne servent plus et ne ramènent plus à l'appairage. */
export async function oublierAppareilRetire() {
  if (await currentTablet()) return;
  const c = await cookies();
  for (const nom of [...TABLET_MODES.map(tabletCookieName), TABLET_COOKIE]) if (c.has(nom)) c.delete(nom);
}

/** Chemin de la requête, seulement s'il a été signé par le proxy (sinon "" : aucune page autorisée). */
export async function requestPath(): Promise<string> {
  const h = await headers();
  return verifiedPath((n) => h.get(n));
}

/** La page demandée avec ses paramètres : le lot, le registre ou les dates que le lien visait. */
export async function requestPathAndSearch(): Promise<string> {
  return (await requestPath()) + ((await headers()).get(SEARCH_HEADER) ?? "");
}

/** Tablette appairée à ce navigateur (mémoïsée par requête) ; null sinon. */
export const currentTablet = cache(async (): Promise<TabletSession | null> => {
  const c = await cookies();
  const tokens = tabletTokenOrder(
    TABLET_MODES.map((m) => ({ mode: m, token: c.get(tabletCookieName(m))?.value ?? null })),
    c.get(TABLET_COOKIE)?.value ?? null,
  );
  if (tokens.length === 0) return null;
  const op = c.get(TABLET_OPERATOR_COOKIE)?.value ?? null;
  const veille = c.get(VEILLE_COOKIE)?.value === "1";
  const path = await requestPath();
  // Plusieurs appairages (un par module) : celui dont le module ouvre la page demandée, sinon le premier valide
  // (la page est alors refusée comme avant : retour à /tablette, puis à l'accueil de son module).
  let first: TabletSession | null = null;
  for (const token of tokens) {
    const t = await loadTabletSession(token, op, undefined, undefined, !veille);
    if (!t) continue;
    if (
      tabletAllowedPath(t.device.mode, !!t.operator, path) &&
      (tokens.length === 1 || !isTabletRoot(path) || t.device.mode === "pointeuse")
    )
      return t;
    first ??= t;
  }
  return first;
});

/**
 * Session courante (mémoïsée par requête). Une tablette appairée tient lieu de session, avec ses droits réduits,
 * et l'emporte sur un compte ouvert sur le même navigateur : elle reste verrouillée sur son usage (v0.160).
 */
export const currentSession = cache(async () => {
  // Appareil appairé : il ouvre les pages de son module. Ailleurs (une autre application installée sur le même
  // téléphone, v0.267), le compte connecté sur ce navigateur prend le relais, sinon la connexion est demandée.
  if (await currentTablet()) {
    const ts = await tabletAsSession();
    if (ts) return ts;
  }
  const token = await readSessionToken();
  const veille = (await cookies()).get(VEILLE_COOKIE)?.value === "1";
  const s = token ? await getSession(token, undefined, veille) : null;
  if (!s) return null;
  // Session d'assistance (/plateforme) : valable seulement si son auteur est toujours administrateur ALTAIR.
  // `expiresAt` : fin de la session d'assistance (2 h), affichée dans le bandeau (audit admin AD-13).
  let assistance: { adminId: string; adminName: string; access: PlatformAccess; expiresAt: Date } | null = null;
  if (s.session.impersonatorUserId) {
    const a = await assistanceAdmin(s.session.impersonatorUserId);
    if (!a) return null;
    assistance = { ...a, expiresAt: s.session.expiresAt };
    markAssistanceRequest(a.adminId);
  }
  // Assistance : liée à la société ouverte par l'administrateur, jamais aux autres sociétés du membre
  // (audit ChatGPT SEC-02, v0.563). Une autre société demande une nouvelle ouverture, journalisée.
  const memberOrgs = await listUserOrganizations(s.user.id);
  const orgs = assistance ? memberOrgs.filter((o) => o.id === s.session.organizationId) : memberOrgs;
  const orgId =
    s.session.organizationId && orgs.some((o) => o.id === s.session.organizationId)
      ? s.session.organizationId
      : (orgs[0]?.id ?? null);
  const ctx = orgId ? await loadAccessContext(s.user.id, orgId) : null;
  // Accès vérifié : la suite de la requête ne voit plus, dans la base, que les lignes de cette organisation (RLS, ADR-180).
  if (ctx) bindTenant(ctx.organizationId);
  const org: SessionOrg | null = ctx ? await getOrganization(ctx) : null;
  return {
    user: {
      id: s.user.id,
      email: s.user.email,
      displayName: s.user.displayName,
      mfaEnabled: !!s.user.totpEnabledAt,
      platformAdmin: s.user.platformAdmin && !assistance,
      platformPurchasing: s.user.platformPurchasing && !assistance,
      photoAt: assistance ? null : s.user.photoAt,
    },
    sessionId: s.session.id,
    orgs,
    ctx,
    org,
    tablet: null as TabletSession | null,
    assistance,
  };
});

/** Organisation ouverte. */
type SessionOrg = NonNullable<Awaited<ReturnType<typeof getOrganization>>>;

async function tabletAsSession() {
  const t = await currentTablet();
  if (!t) return null;
  // Seules les pages de la tablette s'ouvrent (pointage, ou HACCP une fois le salarié identifié) : ailleurs, pas de session.
  if (!tabletAllowedPath(t.device.mode, !!t.operator, await requestPath())) return null;
  bindTenant(t.ctx.organizationId);
  const org: SessionOrg | null = await getOrganization(t.ctx);
  if (!org) return null;
  return {
    // La tablette elle-même est le second facteur : pas de double authentification à imposer.
    user: {
      id: t.user.id,
      email: t.user.email,
      displayName: t.user.displayName,
      mfaEnabled: true,
      platformAdmin: false,
      platformPurchasing: false,
      photoAt: null,
    },
    sessionId: `tablet:${t.device.id}`,
    orgs: [{ id: org.id, name: org.name, isDemo: org.isDemo, isTest: org.isTest, role: t.ctx.role }],
    ctx: t.ctx as AccessContext | null,
    org,
    tablet: t,
    assistance: null as { adminId: string; adminName: string; access: PlatformAccess; expiresAt: Date } | null,
  };
}

/**
 * `arret` : page, action ou téléchargement qui reste ouvert quand l'accès du compte est arrêté (s'abonner, reprendre ses
 * données, fermer son compte, son profil). Écrit à chaque endroit concerné, jamais déduit de l'adresse demandée : une
 * action peut être envoyée à n'importe quelle adresse.
 */
type AccessOptions = { arret?: boolean };

/**
 * Session pour les routes (téléchargements, exports, PDF) : comme currentSession, mais nulle tant qu'une double
 * authentification imposée n'est pas activée, comme pour les pages.
 */
export async function routeSession(opts?: AccessOptions) {
  const s = await currentSession();
  if (!s) return null;
  // Accès arrêté : ni téléchargement ni export, sauf ceux qui rendent ses données au membre.
  if (!opts?.arret && (await accessCut(s))) return null;
  if (
    s.ctx &&
    s.org &&
    mfaSetupRequired(s.org, s.ctx.role, s.user.mfaEnabled, s.user.platformAdmin) &&
    encryptionAvailable()
  )
    return null;
  return s;
}

/**
 * Offre de ce compte (mémoïsée par requête) : période gratuite, abonnement, impayé ou accès arrêté ; null si non concerné.
 */
export const currentBilling = cache(async (): Promise<BillingState | null> => {
  const s = await currentSession();
  return s?.org ? accountBillingState(s.org) : null;
});

/** Période gratuite finie sans abonnement, ou impayé trop ancien. L'équipe ALTAIR en assistance garde l'accès pour aider. */
export async function accessCut(s: { assistance: unknown; user: { platformAdmin: boolean } }): Promise<boolean> {
  if (s.assistance || s.user.platformAdmin) return false;
  return (await currentBilling())?.kind === "coupe";
}

/** Borne de pointage : arrêtée avec l'accès du compte, ou quand il n'a plus le module RH & Planning. */
export async function tabletStopped(t: TabletSession): Promise<boolean> {
  const org = await getOrganization(t.ctx);
  if (!org) return true;
  if ((await accountBillingState(org))?.kind === "coupe") return true;
  return (
    pathHidden(TABLET_HOME[t.device.mode], viewOf(org)) ||
    (t.device.mode === "pointeuse" && pathHidden("/pointeuse", viewOf(org)))
  );
}

/** Garde de page : connexion obligatoire, organisation active, permission éventuelle. */
/** Où va « / » quand le témoin de session ne correspond plus à rien : le site public. */
export const STALE_HOME = "/decouvrir";

/**
 * HX-10 (v0.618.2, choix de Jonas du 19/12) : sur une tablette HACCP, un enregistrement (action serveur avec un droit
 * autre que « voir ») demande un prénom choisi. Sans prénom, retour à la page, qui affiche « Qui êtes-vous ? ».
 * Les envois hors ligne (`horsLigne`) passent toujours : un relevé fait sans réseau n'est jamais perdu.
 */
async function needsTabletPerson(t: TabletSession | null, permission: Permission | undefined) {
  if (!t || t.device.mode !== "haccp" || t.operator?.employeeId || !permission || permission.endsWith(".view"))
    return false;
  if (!(await headers()).get("next-action")) return false;
  return (await haccpPeople(t, todayParis())).length > 0;
}

/**
 * Même contrôle que `requirePage`, pour une action qui sait rendre un message : rien n'est enregistré, l'écran demande le
 * prénom et la page reste montée derrière (`BehindGate`). null : la personne est connue, continuer.
 */
export async function refusPrenom(permission: Permission): Promise<string | null> {
  const s = await currentSession();
  if (!s || !(await needsTabletPerson(s.tablet, permission))) return null;
  await noteRefusal(REFUS_PRENOM);
  return REFUS_PRENOM;
}

type Session = NonNullable<Awaited<ReturnType<typeof currentSession>>>;

/** Personne n'est connecté : la connexion, ou l'écran de l'appareil appairé. */
async function renvoiSansSession(): Promise<never> {
  // Appareil appairé hors de ses pages : retour à son écran, sauf pour l'application d'un autre module (icône
  // HACCP, Commandes, Mon planning sur le même téléphone) qui demande sa propre connexion et y revient ensuite.
  const t = await currentTablet();
  const path = await requestPath();
  // « / » avec un témoin de session périmé (session expirée ou fermée ailleurs, appareil désappairé) : le proxy a cru
  // à un compte connecté et n'a pas affiché le site public. On y envoie le visiteur au lieu de l'enfermer sur la
  // connexion, d'où « / » ramenait toujours à la connexion (v0.317).
  if (!t && path === "/") redirect(STALE_HOME);
  // Appareil retiré par un responsable, ou lien perdu : l'équipe n'a ni e-mail ni mot de passe à taper (appli HACCP, tour 22).
  const retire = t ? null : await modeAppareilRetire(path);
  if (retire) redirect(`/tablette?retire=${retire}`);
  if (t && (tabletOwnsPath(t.device.mode, path) || !moduleAppForPath(path))) redirect("/tablette");
  // Notification touchée avec une session fermée : la connexion ramène au jour ou à la fiche visés, pas seulement à la page.
  redirect(loginUrlFor(pageReturnPath(path, (await headers()).get(SEARCH_HEADER))));
}

/** Ramène un compte « Mon planning seulement » à son application. */
async function renvoiMonPlanning(s: Session, ctx: NonNullable<Session["ctx"]>): Promise<void> {
  // Compte « Mon planning seulement » (v0.235) : l'application salarié et son pointage au téléphone (QR code de la borne,
  // v0.539) ; toute autre page ramène à Mon planning, ou au pointage dans l'application POINTEUSE (qui n'ouvre pas
  // Mon planning : le salarié y restait bloqué sur « page d'un autre module », audit du 17/12/2026, APP-02).
  if (!s.tablet && isPlanningOnly(ctx)) {
    const path = await requestPath();
    const open = planningOnlyPath(path);
    if (open !== path) {
      const app = storeAppFromUserAgent((await headers()).get("user-agent"));
      redirect(app?.code === "pointeuse" ? PHONE_PUNCH : (open ?? PLANNING_APP));
    }
  }
}

/** Abonnement arrêté : la page pour s'abonner, ou le message d'arrêt. */
async function renvoiAcces(s: Session, ctx: NonNullable<Session["ctx"]>, arret: boolean): Promise<void> {
  // S'abonner ne se propose que sur le site, à la personne qui décide (jamais dans une application des stores).
  const canSubscribe =
    !s.tablet && hasPermission(ctx, "structure.manage") && !storeAppFromUserAgent((await headers()).get("user-agent"));
  if (!canSubscribe) redirect("/acces-arrete");
  if (!arret) redirect("/administration/abonnement");
}

export async function requirePage(permission?: Permission, opts?: { horsLigne?: boolean } & AccessOptions) {
  const s = await currentSession();
  // Tablette appairée hors de ses pages : retour à son écran plutôt qu'à la connexion.
  if (!s) return renvoiSansSession();
  if (!s.ctx || !s.org) redirect("/sans-organisation");
  await renvoiMonPlanning(s, s.ctx);
  if (await accessCut(s)) await renvoiAcces(s, s.ctx, !!opts?.arret);
  // Module masqué (pack non choisi, ou côté Finance et Pilotage coupé) : retour à l'accueil, jamais une page à moitié vide.
  // Une tablette de ce module s'arrête aussi : elle affiche le message d'arrêt au lieu de l'accueil, qu'elle n'a pas.
  if (pathHidden(await requestPath(), viewOf(s.org))) redirect(s.tablet ? "/acces-arrete" : "/?masque=1");
  // Sans clé de chiffrement, la double authentification ne peut pas s'activer : on n'enferme personne.
  if (mfaSetupRequired(s.org, s.ctx.role, s.user.mfaEnabled, s.user.platformAdmin) && encryptionAvailable()) {
    const path = await requestPath();
    if (path !== "/profil") redirect("/profil?2fa=obligatoire");
  }
  // Salarié sans « Voir l'équipe et le planning » qui ouvre le planning (application des stores PLANNING, dont c'est la page
  // de départ) : son propre planning plutôt qu'« Accès refusé » (v0.376, l'application restait bloquée sur ce refus).
  if (
    permission === "team.view" &&
    !s.tablet &&
    !hasPermission(s.ctx, permission) &&
    hasPermission(s.ctx, "self.view")
  ) {
    const path = await requestPath();
    if (path === "/planning" || path.startsWith("/planning/")) redirect(PLANNING_APP);
  }
  // Accueil du module Achats (page de départ de l'appli COMMANDE) avec le stock seul, les achats seuls ou les fiches seules :
  // la première page ouverte à ce compte, au lieu d'un refus dès l'ouverture (CMD-378).
  if (!s.tablet && (await requestPath()) === "/achats/accueil") {
    const premiere = premierePageAchats(s.ctx);
    if (premiere !== "/achats/accueil") redirect(premiere);
  }
  if (permission && !hasPermission(s.ctx, permission))
    redirect(`/acces-refuse?permission=${encodeURIComponent(permission)}`);
  // Page qui lit aussi autre chose : le droit qui manque est nommé, au lieu d'un écran d'erreur (C08-226).
  const enPlus = droitManquant(s.ctx, await requestPath());
  if (enPlus) redirect(`/acces-refuse?permission=${encodeURIComponent(enPlus)}`);
  if (!opts?.horsLigne && (await needsTabletPerson(s.tablet, permission))) {
    // Appli HACCP, tour 12 : sans témoin modifié, Next garde la mise en page affichée. Après 30 minutes sur la même page,
    // le prénom restait allumé et chaque envoi vidait le formulaire sans rien enregistrer ni rien dire.
    await noteRefusal(REFUS_PRENOM);
    // C01-092 : la même page, avec ses paramètres. « Avec le produit » revenait sur la rafale, la saisie était perdue.
    redirect(await requestPathAndSearch());
  }
  // Page protégée par un droit sensible : consultation tracée (journal des consultations, ADR-182), jamais bloquante.
  if (isSensitive(permission) && !s.tablet) {
    const path = await requestPath();
    await recordSensitiveView(s.ctx, permission, path).catch((e) => console.error("[audit] consultation sensible", e));
  }
  return { ...s, ctx: s.ctx, org: s.org };
}
