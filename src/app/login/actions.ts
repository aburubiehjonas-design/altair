"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { login, logout } from "@/lib/services/auth";
import { clearSessionCookie, readSessionToken, requestMeta, setSessionCookie } from "@/lib/auth/session";

export type LoginState = { error: string | null; email: string };

const schema = z.object({ email: z.string().trim().email("Adresse e-mail invalide").max(200), password: z.string().min(1, "Mot de passe obligatoire").max(256) });

export async function loginAction(_prev: LoginState, form: FormData): Promise<LoginState> {
  const parsed = schema.safeParse({ email: form.get("email"), password: form.get("password") });
  const email = String(form.get("email") ?? "");
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Saisie invalide", email };
  let result;
  try {
    result = await login(parsed.data.email, parsed.data.password, await requestMeta());
  } catch (e) {
    console.error("[auth] échec technique de connexion", e);
    return { error: "Service d'authentification indisponible. Réessayez dans un instant.", email };
  }
  if (!result.ok) {
    const msg = { invalid: "E-mail ou mot de passe incorrect.", locked: "Compte temporairement verrouillé après plusieurs échecs. Réessayez dans 15 minutes.", disabled: "Ce compte est désactivé." }[result.reason];
    return { error: msg, email };
  }
  await setSessionCookie(result.token, result.expiresAt);
  redirect("/");
}

export async function logoutAction() {
  const token = await readSessionToken();
  if (token) await logout(token);
  await clearSessionCookie();
  redirect("/login");
}
