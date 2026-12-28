"use server";
import { SharedSettingError } from "@/lib/services/core/scope";
import { COOKIE_ANNONCE_ERREURS, SUIVI_ERREURS_DEBUT } from "@/lib/site/legal";
import { quietAction } from "@/lib/actions/quiet";
import { switchBack } from "@/lib/web/switch-back";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import {
  clearAdminReturnCookie,
  currentSession,
  readAdminReturnToken,
  readSessionToken,
  requestMeta,
  requirePage,
  setAdminReturnCookie,
  setSessionCookie,
} from "@/lib/auth/session";
import { getSession, keepAdminSessionUntil } from "@/lib/services/core/auth";
import { listUserOrganizations } from "@/lib/services/core/access";
import { PlatformAccessError, PlatformActionError, isPlatformAdmin } from "@/lib/services/platform/platform";
import { SIDES, pathHidden, viewFor } from "@/lib/modules/packs";
import { endAssistance, startAssistance } from "@/lib/services/platform/platform-admin";
import { moveSessionToOrganization, organizationModulePacks } from "@/lib/services/account/session-organization";
import { ModulePacksError, setModulePacks } from "@/lib/services/account/module-packs";
import { PACK_LABEL } from "@/lib/modules/packs";
import type { FormState } from "@/components/ui/action-form";
import { HOME_ITEMS } from "@/lib/home/prefs";
import { saveHomeVisible } from "@/lib/services/steering/home-prefs";
import { asForm } from "@/lib/web/action-args";

/**
 * Rubrique d'arrivée : celle en cours si le restaurant choisi a ce module, sinon l'accueil. Évite une seconde redirection
 * (page masquée) après le changement.
 */
async function landing(back: string, organizationId: string) {
  const packs = await organizationModulePacks(organizationId);
  if (!packs) return "/";
  return pathHidden(back, viewFor(packs, SIDES)) ? "/" : back;
}

/**
 * Sélecteur sous le logo. Société dont on est membre : changement ordinaire. Super-administrateur (v0.307) : tout client de la
 * plateforme, en ouvrant l'assistance existante (connexion auditée sur le compte du propriétaire, bandeau,
 * « Quitter ») ; d'un client à l'autre, l'assistance en cours est fermée et la suivante ouverte ; retour à sa propre
 * société, sa session d'administrateur est reprise. Le droit est relu en base à chaque fois.
 */
export async function switchOrganizationAction(form: FormData) {
  form = asForm(form);
  return quietAction("switchOrganizationAction", async () => {
    const s = await currentSession();
    if (!s) redirect("/login");
    const orgId = String(form.get("organizationId") ?? "");
    const back = switchBack(form.get("back"));
    // Motif d'assistance toujours écrit au journal du client (audit cyber CY-09) : ici, le sélecteur de restaurants.
    const meta = { ...(await requestMeta()), reason: "Ouvert depuis le sélecteur de restaurants" };
    // Assistance en cours : l'administrateur qui l'a ouverte, s'il est toujours super-administrateur.
    // Super-administrateur : relu en base.
    const adminId = s.assistance
      ? (await isPlatformAdmin(s.assistance.adminId))
        ? s.assistance.adminId
        : null
      : s.user.platformAdmin && (await isPlatformAdmin(s.user.id))
        ? s.user.id
        : null;
    if (s.orgs.some((o) => o.id === orgId)) {
      await moveSessionToOrganization({
        sessionId: s.sessionId,
        userId: s.user.id,
        organizationId: orgId,
        source: s.assistance ? "assistance" : undefined,
      });
      // Le bouton retour rouvrait les pages de l'ancien restaurant, gardées par le navigateur (C11-165).
      revalidatePath("/", "layout");
      redirect(await landing(back, orgId));
    }
    if (!adminId) redirect("/acces-refuse?permission=organization");
    const current = await readSessionToken();
    if (s.assistance) {
      // La session de l'administrateur, gardée à part : elle doit être la sienne, et ne pas être elle-même une assistance.
      const backToken = await readAdminReturnToken();
      const own = backToken ? await getSession(backToken) : null;
      if (!backToken || !own || own.user.id !== adminId || own.session.impersonatorUserId) redirect("/login");
      if ((await listUserOrganizations(adminId)).some((o) => o.id === orgId)) {
        // Retour sur sa propre société : fin de l'assistance, sa session reprend, sur la société choisie.
        if (current) await endAssistance(current, meta);
        await clearAdminReturnCookie();
        await setSessionCookie(backToken, own.session.expiresAt);
        await moveSessionToOrganization({ sessionId: own.session.id, userId: adminId, organizationId: orgId });
        redirect(await landing(back, orgId));
      }
      // Autre client : la nouvelle assistance s'ouvre d'abord (en cas de refus, on reste où l'on est), puis l'ancienne est fermée.
      let started: Awaited<ReturnType<typeof startAssistance>>;
      try {
        started = await startAssistance(adminId, orgId, { ...meta, fromToken: current });
      } catch (e) {
        if (e instanceof PlatformActionError || e instanceof PlatformAccessError) redirect(back);
        throw e;
      }
      if (current) await endAssistance(current, meta);
      // Session de l'administrateur gardée jusqu'à la fin de la nouvelle assistance (AA-07 : 1 h sans activité sinon).
      const kept = await keepAdminSessionUntil(backToken, started.expiresAt);
      await setAdminReturnCookie(backToken, kept ?? own.session.expiresAt);
      await setSessionCookie(started.token, started.expiresAt);
      redirect(await landing(back, orgId));
    }
    // Super-administrateur sur sa propre session : assistance sur le client choisi, sa session gardée pour le retour.
    const mine = current ? await getSession(current) : null;
    if (!current || !mine || mine.user.id !== adminId) redirect("/login");
    let started: Awaited<ReturnType<typeof startAssistance>>;
    try {
      started = await startAssistance(adminId, orgId, { ...meta, fromToken: current });
    } catch (e) {
      if (e instanceof PlatformActionError || e instanceof PlatformAccessError) redirect(`/plateforme/${orgId}`);
      throw e;
    }
    const kept = await keepAdminSessionUntil(current, started.expiresAt);
    await setAdminReturnCookie(current, kept ?? mine.session.expiresAt);
    await setSessionCookie(started.token, started.expiresAt);
    redirect(await landing(back, orgId));
  });
}

/** Packs de modules de l'organisation (HACCP, RH & Planning, Achats), choisis depuis l'accueil par la direction. */
export async function saveModulePacksAction(_p: FormState, form: FormData): Promise<FormState> {
  form = asForm(form);
  const s = await requirePage("structure.manage");
  try {
    const packs = await setModulePacks(
      s.ctx,
      form.getAll("packs").map(String).slice(0, 10),
      undefined,
      form.has("packsVus") ? String(form.get("packsVus")).split(",") : null,
    );
    revalidatePath("/", "layout");
    return { status: "success", message: `Modules enregistrés : ${packs.map((p) => PACK_LABEL[p]).join(", ")}.` };
  } catch (e) {
    if (e instanceof ModulePacksError || e instanceof SharedSettingError)
      return { status: "error", message: e.message };
    throw e;
  }
}

/** « Personnaliser » l'accueil : les blocs et les chiffres que la personne veut voir (sa ligne seulement). */
export async function saveHomeDisplayAction(_p: FormState, form: FormData): Promise<FormState> {
  form = asForm(form);
  const s = await requirePage("dashboard.view");
  const list = (name: string) =>
    form
      .getAll(name)
      .map(String)
      .slice(0, HOME_ITEMS.length + 1);
  // Une page ouverte avant cette version n'envoie pas « avant » : elle enregistre toute sa liste, comme jusqu'ici.
  await saveHomeVisible(s.ctx, list("voir"), form.has("avant") ? list("avant") : null);
  revalidatePath("/");
  return { status: "success", message: "Affichage enregistré." };
}

/** Annonce du suivi des erreurs lue : le bandeau ne revient plus sur cet appareil. */
export async function annonceErreursLueAction() {
  return quietAction("annonceErreursLueAction", async () => {
    if (!(await currentSession())) redirect("/login");
    (await cookies()).set(COOKIE_ANNONCE_ERREURS, "1", {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      expires: SUIVI_ERREURS_DEBUT,
    });
    revalidatePath("/", "layout");
  });
}
