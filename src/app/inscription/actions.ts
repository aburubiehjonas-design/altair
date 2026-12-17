"use server";
import { redirect } from "next/navigation";
import { requestMeta, setSessionCookie } from "@/lib/auth/session";
import { login } from "@/lib/services/core/auth";
import {
  confirmSignupEmail,
  lookupSiretForSignup,
  registerRestaurant,
  resendVerification,
} from "@/lib/services/account/signup";
import { DirectoryError } from "@/lib/structure/company-directory";
import type { SiretLookupResult } from "@/app/(app)/administration/siret-actions";
import { deliverAfterResponse } from "@/lib/web/mail-after";

export type SignupState = { done: boolean; error: string | null };
const FIELDS = [
  "companyName",
  "establishmentName",
  "city",
  "firstName",
  "lastName",
  "email",
  "password",
  "siret",
  "legalForm",
  "vatNumber",
  "registeredAddress",
  "representativeName",
  "representativeTitle",
  "urssaf",
  "addressLine",
  "postalCode",
  "apeCode",
  "idcc",
  "contactEmail",
  "contactPhone",
] as const;

/**
 * Inscription (v0.201) : le compte est créé et activé tout de suite, puis la personne est connectée et arrive sur son accueil.
 * Aucun e-mail de confirmation. v0.348 : fiche remplie depuis le SIRET ; les modules se choisissent à la première connexion.
 */
export async function signupAction(_p: SignupState, f: FormData): Promise<SignupState> {
  const input: Record<string, unknown> = Object.fromEntries(
    FIELDS.map((k) => [k, String(f.get(k) ?? "").slice(0, 1000)]),
  );
  if (String(f.get("confirm") ?? "") !== String(f.get("password") ?? ""))
    return { done: false, error: "Les deux mots de passe ne correspondent pas." };
  input.acceptTerms = f.get("acceptTerms") === "on";
  let session: { token: string; expiresAt: Date; userId: string } | null = null;
  try {
    const meta = await requestMeta();
    const r = await registerRestaurant(input, meta, {
      stamp: String(f.get("stamp") ?? ""),
      honeypot: String(f.get("website") ?? ""),
    });
    if (!r.ok) return { done: false, error: r.error };
    if (r.outcome !== "created" || !r.email) return { done: true, error: null };
    const l = await login(r.email, String(f.get("password") ?? ""), meta);
    if (l.ok === true) session = { token: l.token, expiresAt: l.expiresAt, userId: l.userId };
  } catch (e) {
    console.error("[inscription]", e);
    return { done: false, error: "Erreur technique : réessayez dans un instant." };
  }
  // Compte créé mais connexion impossible (limite de tentatives…) : la page invite à se connecter.
  if (!session) return { done: true, error: null };
  await setSessionCookie(session.token, session.expiresAt);
  redirect("/");
}

/** SIRET tapé sur la page d'inscription : fiche de l'annuaire public (lecture seule, limitée par adresse IP). */
export async function signupSiretAction(raw: string): Promise<SiretLookupResult> {
  try {
    return { ok: true, facts: await lookupSiretForSignup(String(raw ?? "").slice(0, 30), await requestMeta()) };
  } catch (e) {
    if (e instanceof DirectoryError) return { ok: false, error: e.message };
    console.error("[inscription › siret]", e);
    return {
      ok: false,
      error: "Annuaire des entreprises indisponible pour le moment : remplissez la fiche à la main.",
    };
  }
}

export type ResendState = { done: boolean; error: string | null };

export async function resendAction(_p: ResendState, f: FormData): Promise<ResendState> {
  const email = String(f.get("email") ?? "").trim();
  if (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return { done: false, error: "Adresse e-mail invalide." };
  try {
    const r = await resendVerification(email, await requestMeta());
    if (!r.ok) return { done: false, error: r.error };
    if (r.sent && r.mailOrganizationId) deliverAfterResponse(r.mailOrganizationId);
  } catch (e) {
    console.error("[inscription › renvoi]", e);
  }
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
