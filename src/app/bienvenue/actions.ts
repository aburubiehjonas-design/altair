"use server";
import { redirect } from "next/navigation";
import { requestMeta, setSessionCookie } from "@/lib/auth/session";
import { SpaceError } from "@/lib/services/team/employee-commun";
import { acceptInvite, inviteLinkStatus } from "@/lib/services/team/employee-invitations";
import { retenirAppareil } from "@/lib/web/retenir-appareil";
import { asForm, asText } from "@/lib/web/action-args";

export type WelcomeState = { error: string | null };

export async function inviteInfoAction(token: string) {
  token = asText(token);
  if (!token || token.length > 256) return { status: "invalid" as const };
  return inviteLinkStatus(token);
}

export async function acceptInviteAction(_p: WelcomeState, f: FormData): Promise<WelcomeState> {
  f = asForm(f);
  const token = String(f.get("token") ?? ""),
    password = String(f.get("password") ?? ""),
    confirm = String(f.get("confirm") ?? "");
  if (!token || token.length > 256) return { error: "Ce lien ne fonctionne pas : demandez-en un nouveau." };
  if (password !== confirm) return { error: "Les mots de passe ne correspondent pas." };
  let session;
  try {
    session = await acceptInvite(token, password, await requestMeta());
  } catch (e) {
    if (e instanceof SpaceError) return { error: e.message };
    console.error("[bienvenue]", e);
    return { error: "Erreur technique : réessayez dans un instant." };
  }
  await setSessionCookie(session.token, session.expiresAt);
  await retenirAppareil(session.userId, session.token);
  redirect("/");
}
