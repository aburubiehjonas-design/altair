import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getSession } from "@/lib/services/auth";
import { loadAccessContext, listUserOrganizations } from "@/lib/services/access";
import { getOrganization } from "@/lib/services/structure";
import { hasPermission, mfaSetupRequired, type Permission } from "./permissions";
import { encryptionAvailable } from "./secret-box";

const PROD = process.env.NODE_ENV === "production";
export const SESSION_COOKIE = PROD ? "__Host-altair_session" : "altair_session";

export async function setSessionCookie(token: string, expiresAt: Date) {
  (await cookies()).set(SESSION_COOKIE, token, { httpOnly: true, secure: PROD, sameSite: "lax", path: "/", expires: expiresAt });
}
export async function clearSessionCookie() {
  (await cookies()).delete(SESSION_COOKIE);
}
const MFA_COOKIE = PROD ? "__Host-altair_mfa" : "altair_mfa";
export async function setMfaCookie(token: string, expiresAt: Date) {
  (await cookies()).set(MFA_COOKIE, token, { httpOnly: true, secure: PROD, sameSite: "strict", path: "/", expires: expiresAt });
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
  return { ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null, userAgent: h.get("user-agent") };
}

/** Session courante (mémoïsée par requête). */
export const currentSession = cache(async () => {
  const token = await readSessionToken();
  if (!token) return null;
  const s = await getSession(token);
  if (!s) return null;
  const orgs = await listUserOrganizations(s.user.id);
  const orgId = s.session.organizationId && orgs.some((o) => o.id === s.session.organizationId) ? s.session.organizationId : orgs[0]?.id ?? null;
  const ctx = orgId ? await loadAccessContext(s.user.id, orgId) : null;
  const org = ctx ? await getOrganization(ctx) : null;
  return { user: { id: s.user.id, email: s.user.email, displayName: s.user.displayName, mfaEnabled: !!s.user.totpEnabledAt, platformAdmin: s.user.platformAdmin }, sessionId: s.session.id, orgs, ctx, org };
});

/** Garde de page : connexion obligatoire, organisation active, permission éventuelle. */
export async function requirePage(permission?: Permission) {
  const s = await currentSession();
  if (!s) redirect("/login");
  if (!s.ctx || !s.org) redirect("/sans-organisation");
  // Sans clé de chiffrement, la double authentification ne peut pas s'activer : on n'enferme personne.
  if (mfaSetupRequired(s.org, s.ctx.role, s.user.mfaEnabled) && encryptionAvailable()) {
    const path = (await headers()).get("x-altair-path") ?? "";
    if (path !== "/profil") redirect("/profil?2fa=obligatoire");
  }
  if (permission && !hasPermission(s.ctx.role, permission)) redirect(`/acces-refuse?permission=${encodeURIComponent(permission)}`);
  return { ...s, ctx: s.ctx, org: s.org };
}

/** Garde de page : comme requirePage (connexion, organisation, double authentification), avec au moins une des permissions. */
export async function requireAnyPage(permissions: readonly Permission[]) {
  const s = await requirePage();
  if (!permissions.some((p) => hasPermission(s.ctx.role, p))) redirect(`/acces-refuse?permission=${encodeURIComponent(permissions[0] ?? "")}`);
  return s;
}
