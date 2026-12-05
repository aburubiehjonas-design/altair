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
import { toggleNavFavorite } from "@/lib/services/account";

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

/** Ajoute ou retire une entrée des favoris du menu latéral (préférence personnelle, suit le compte). */
export async function toggleNavFavoriteAction(id: string): Promise<{ ok: true; favorites: string[] } | { ok: false; message: string }> {
  const s = await requirePage();
  try {
    const favorites = await toggleNavFavorite(s.ctx, String(id));
    revalidatePath("/", "layout");
    return { ok: true, favorites };
  } catch (e) {
    return { ok: false, message: e instanceof Error && /favoris|inconnue/.test(e.message) ? e.message : "Favori non enregistré." };
  }
}
