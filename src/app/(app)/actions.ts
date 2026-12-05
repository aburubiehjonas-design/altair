"use server";
import { quietAction } from "@/lib/actions/quiet";
import { and, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { db, schema } from "@/lib/db/client";
import { revalidatePath } from "next/cache";
import { currentSession, requirePage } from "@/lib/auth/session";
import { dismissGettingStarted } from "@/lib/services/getting-started";
import { writeAudit } from "@/lib/services/audit";
import { enterDemoMode, leaveDemoMode } from "@/lib/demo/demo-mode";
import { ModulePacksError, setModulePacks } from "@/lib/services/module-packs";
import { PACK_LABEL } from "@/lib/modules/packs";
import type { FormState } from "@/components/ui/action-form";

export async function switchOrganizationAction(form: FormData) {
  return quietAction("switchOrganizationAction", async () => {
    const s = await currentSession();
    if (!s) redirect("/login");
    const orgId = String(form.get("organizationId") ?? "");
    if (!s.orgs.some((o) => o.id === orgId)) redirect("/acces-refuse?permission=organization");
    await db.update(schema.sessions).set({ organizationId: orgId }).where(and(eq(schema.sessions.id, s.sessionId), eq(schema.sessions.userId, s.user.id)));
    await writeAudit(db, { organizationId: orgId, userId: s.user.id, action: "session.switch_organization", entityType: "organization", entityId: orgId });
    redirect("/");
  });
}

/** Masque la liste « Bien démarrer » de la page d'accueil (direction uniquement, tracé dans l'audit). */
export async function dismissGettingStartedAction() {
  const s = await requirePage("structure.manage");
  await dismissGettingStarted(s.ctx);
  revalidatePath("/");
}

/** Bouton « Démonstration » (super-administrateur) : ouvre l'organisation de démonstration du jour, tout relié, données fictives. */
export async function enterDemoAction() {
  const s = await currentSession();
  if (!s) redirect("/login");
  if (!s.user.platformAdmin) redirect("/acces-refuse?permission=platform.admin");
  await enterDemoMode({ id: s.user.id, platformAdmin: s.user.platformAdmin }, s.sessionId, s.org?.id ?? null);
  revalidatePath("/", "layout");
  redirect("/");
}

/** Quitte la démonstration : retour à la vraie organisation. */
export async function leaveDemoAction() {
  const s = await currentSession();
  if (!s) redirect("/login");
  await leaveDemoMode(s.user.id, s.sessionId);
  revalidatePath("/", "layout");
  redirect("/");
}

/** Packs de modules de l'organisation (HACCP, RH & Planning, Achats), choisis depuis l'accueil par la direction. */
export async function saveModulePacksAction(_p: FormState, form: FormData): Promise<FormState> {
  const s = await requirePage("structure.manage");
  try {
    const packs = await setModulePacks(s.ctx, form.getAll("packs").map(String).slice(0, 10));
    revalidatePath("/", "layout");
    return { status: "success", message: `Modules enregistrés : ${packs.map((p) => PACK_LABEL[p]).join(", ")}.` };
  } catch (e) {
    if (e instanceof ModulePacksError) return { status: "error", message: e.message };
    throw e;
  }
}
