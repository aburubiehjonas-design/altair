"use server";
import { requestMeta } from "@/lib/auth/session";
import { confirmSignupEmail, registerRestaurant, resendVerification } from "@/lib/services/signup";
import { deliverAfterResponse } from "@/lib/web/mail-after";

export type SignupState = { done: boolean; error: string | null };
const FIELDS = ["companyName", "establishmentName", "city", "firstName", "lastName", "email", "password"] as const;

/** Réponse identique que l'adresse soit nouvelle ou déjà inscrite : on ne révèle jamais si une adresse a un compte. */
export async function signupAction(_p: SignupState, f: FormData): Promise<SignupState> {
  const input: Record<string, unknown> = Object.fromEntries(FIELDS.map((k) => [k, String(f.get(k) ?? "").slice(0, 1000)]));
  if (String(f.get("confirm") ?? "") !== String(f.get("password") ?? "")) return { done: false, error: "Les deux mots de passe ne correspondent pas." };
  input.acceptTerms = f.get("acceptTerms") === "on";
  // Packs cochés (HACCP, RH & Planning, Achats) : au moins un, vérifié par le service.
  input.modulePacks = f.getAll("packs").map(String).slice(0, 10);
  try {
    const r = await registerRestaurant(input, await requestMeta(), { stamp: String(f.get("stamp") ?? ""), honeypot: String(f.get("website") ?? "") });
    if (!r.ok) return { done: false, error: r.error };
    if (r.sent && r.mailOrganizationId) deliverAfterResponse(r.mailOrganizationId);
    return { done: true, error: null };
  } catch (e) {
    console.error("[inscription]", e);
    return { done: false, error: "Erreur technique : rien n'a été créé. Réessayez dans un instant." };
  }
}

export type ResendState = { done: boolean; error: string | null };

export async function resendAction(_p: ResendState, f: FormData): Promise<ResendState> {
  const email = String(f.get("email") ?? "").trim();
  if (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { done: false, error: "Adresse e-mail invalide." };
  try {
    const r = await resendVerification(email, await requestMeta());
    if (!r.ok) return { done: false, error: r.error };
    if (r.sent && r.mailOrganizationId) deliverAfterResponse(r.mailOrganizationId);
  } catch (e) { console.error("[inscription › renvoi]", e); }
  return { done: true, error: null };
}

export type ConfirmState = { result: "ok" | "invalid" | "password" | "throttled" | null };

/** Confirmation : le jeton du lien et le mot de passe choisi à l'inscription. */
export async function confirmAction(token: string, password: string): Promise<ConfirmState> {
  if (typeof token !== "string" || !token || token.length > 256) return { result: "invalid" };
  if (typeof password !== "string" || password.length > 256) return { result: "password" };
  try {
    const r = await confirmSignupEmail(token, password, await requestMeta());
    return { result: r.ok ? "ok" : r.reason };
  } catch (e) {
    console.error("[inscription › confirmation]", e);
    return { result: "invalid" };
  }
}
