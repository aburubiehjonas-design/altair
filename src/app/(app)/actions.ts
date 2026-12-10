"use server";
import { quietAction } from "@/lib/actions/quiet";
import { switchBack } from "@/lib/web/switch-back";
import { and, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { db, schema } from "@/lib/db/client";
import { revalidatePath } from "next/cache";
import { clearAdminReturnCookie, currentSession, readAdminReturnToken, readSessionToken, requestMeta, requirePage, setAdminReturnCookie, setSessionCookie } from "@/lib/auth/session";
import { getSession } from "@/lib/services/auth";
import { listUserOrganizations } from "@/lib/services/access";
import { PlatformAccessError, PlatformActionError, assistanceModules, platformAccess, type PlatformAccess } from "@/lib/services/platform";
import { SIDES, pathHidden, viewFor } from "@/lib/modules/packs";
import { endAssistance, startAssistance } from "@/lib/services/platform-admin";
import { dismissGettingStarted } from "@/lib/services/getting-started";
import { writeAudit } from "@/lib/services/audit";
import { ModulePacksError, setModulePacks } from "@/lib/services/module-packs";
import { PACK_LABEL } from "@/lib/modules/packs";
import type { FormState } from "@/components/ui/action-form";

/**
 * Rubrique d'arrivée : celle en cours si le restaurant choisi l'a (ses modules, et ceux du pôle pendant une assistance
 * d'un membre de l'équipe), sinon l'accueil. Évite une seconde redirection (page masquée) après le changement.
 */
async function landing(back: string, organizationId: string, access: PlatformAccess | null) {
  const [o] = await db.select({ packs: schema.organizations.modulePacks }).from(schema.organizations).where(eq(schema.organizations.id, organizationId)).limit(1);
  if (!o) return "/";
  const restricted = !!access && !access.admin;
  const view = viewFor(restricted ? assistanceModules(access, o.packs) : o.packs, SIDES, !restricted);
  return pathHidden(back, view) ? "/" : back;
}

/**
 * Sélecteur sous le logo. Société dont on est membre : changement ordinaire. Équipe ALTAIR (v0.303) : tout client de la
 * plateforme pour le super-administrateur, les clients confiés pour un membre de pôle, en ouvrant l'assistance existante (connexion auditée sur le compte du propriétaire, bandeau,
 * « Quitter ») ; d'un client à l'autre, l'assistance en cours est fermée et la suivante ouverte ; retour à sa propre
 * société, sa session d'administrateur est reprise. Le droit est relu en base à chaque fois.
 */
export async function switchOrganizationAction(form: FormData) {
  return quietAction("switchOrganizationAction", async () => {
    const s = await currentSession();
    if (!s) redirect("/login");
    const orgId = String(form.get("organizationId") ?? "");
    const back = switchBack(form.get("back"));
    const meta = await requestMeta();
    // Assistance en cours : l'administrateur qui l'a ouverte, s'il est toujours super-administrateur.
    // Équipe ALTAIR (super-administrateur, ou membre d'un pôle sur les clients qui lui sont confiés) : relu en base.
    const adminId = s.assistance ? (await platformAccess(s.assistance.adminId) ? s.assistance.adminId : null) : s.user.platformTeam && await platformAccess(s.user.id) ? s.user.id : null;
    if (s.orgs.some((o) => o.id === orgId)) {
      await db.update(schema.sessions).set({ organizationId: orgId }).where(and(eq(schema.sessions.id, s.sessionId), eq(schema.sessions.userId, s.user.id)));
      await writeAudit(db, { organizationId: orgId, userId: s.user.id, action: "session.switch_organization", entityType: "organization", entityId: orgId, source: s.assistance ? "assistance" : undefined });
      redirect(await landing(back, orgId, s.assistance?.access ?? null));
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
        await db.update(schema.sessions).set({ organizationId: orgId }).where(and(eq(schema.sessions.id, own.session.id), eq(schema.sessions.userId, adminId)));
        await writeAudit(db, { organizationId: orgId, userId: adminId, action: "session.switch_organization", entityType: "organization", entityId: orgId });
        redirect(await landing(back, orgId, null));
      }
      // Autre client : la nouvelle assistance s'ouvre d'abord (en cas de refus, on reste où l'on est), puis l'ancienne est fermée.
      let started: Awaited<ReturnType<typeof startAssistance>>;
      try {
        started = await startAssistance(adminId, orgId, meta);
      } catch (e) {
        if (e instanceof PlatformActionError || e instanceof PlatformAccessError) redirect(back);
        throw e;
      }
      if (current) await endAssistance(current, meta);
      await setSessionCookie(started.token, started.expiresAt);
      redirect(await landing(back, orgId, await platformAccess(adminId)));
    }
    // Super-administrateur sur sa propre session : assistance sur le client choisi, sa session gardée pour le retour.
    const mine = current ? await getSession(current) : null;
    if (!current || !mine || mine.user.id !== adminId) redirect("/login");
    let started: Awaited<ReturnType<typeof startAssistance>>;
    try {
      started = await startAssistance(adminId, orgId, meta);
    } catch (e) {
      if (e instanceof PlatformActionError || e instanceof PlatformAccessError) redirect(`/plateforme/${orgId}`);
      throw e;
    }
    await setAdminReturnCookie(current, mine.session.expiresAt);
    await setSessionCookie(started.token, started.expiresAt);
    redirect(await landing(back, orgId, await platformAccess(adminId)));
  });
}

/** Masque la liste « Bien démarrer » de la page d'accueil (direction uniquement, tracé dans l'audit). */
export async function dismissGettingStartedAction() {
  const s = await requirePage("structure.manage");
  await dismissGettingStarted(s.ctx);
  revalidatePath("/");
}

/** Packs de modules de l'organisation (HACCP, RH & Planning, Achats), choisis depuis l'accueil par la direction. */
export async function saveModulePacksAction(_p: FormState, form: FormData): Promise<FormState> {
  const s = await requirePage("structure.manage");
  if (s.org.assistanceRestricted) return { status: "error", message: "Réservé au client et à l'administrateur ALTAIR." };
  try {
    const packs = await setModulePacks(s.ctx, form.getAll("packs").map(String).slice(0, 10));
    revalidatePath("/", "layout");
    return { status: "success", message: `Modules enregistrés : ${packs.map((p) => PACK_LABEL[p]).join(", ")}.` };
  } catch (e) {
    if (e instanceof ModulePacksError) return { status: "error", message: e.message };
    throw e;
  }
}
