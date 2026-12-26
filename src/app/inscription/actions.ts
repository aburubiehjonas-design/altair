"use server";
import { estAdresseMail } from "@/lib/format/adresse-mail";
import { redirect } from "next/navigation";
import { retenirAppareil } from "@/lib/web/retenir-appareil";
import { requestMeta, setSessionCookie } from "@/lib/auth/session";
import { login } from "@/lib/services/core/auth";
import {
  confirmSignupEmail,
  formStamp,
  lookupSiretForSignup,
  registerRestaurant,
  resendVerification,
} from "@/lib/services/account/signup";
import { DirectoryError } from "@/lib/structure/company-directory";
import type { SiretLookupResult } from "@/app/(app)/administration/siret-actions";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { isValidSiret } from "@/lib/structure/identifiers";
import { asForm, asText } from "@/lib/web/action-args";

export type SignupState = { done: boolean; error: string | null; field?: string; email?: string; stamp?: string };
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
 * Inscription (v0.685, décision du porteur du 20/12/2026) : le compte est créé en attente et un lien de confirmation part par
 * e-mail ; la personne se connecte après avoir confirmé son adresse. v0.348 : fiche remplie depuis le SIRET ; les modules se
 * choisissent à la première connexion.
 */
export async function signupAction(_p: SignupState, f: FormData): Promise<SignupState> {
  f = asForm(f);
  const input: Record<string, unknown> = Object.fromEntries(
    FIELDS.map((k) => [k, String(f.get(k) ?? "").slice(0, 1000)]),
  );
  if (String(f.get("confirm") ?? "") !== String(f.get("password") ?? ""))
    return { done: false, error: "Les deux mots de passe ne correspondent pas." };
  input.acceptTerms = f.get("acceptTerms") === "on";
  try {
    const r = await registerRestaurant(input, await requestMeta(), {
      stamp: String(f.get("stamp") ?? ""),
      honeypot: String(f.get("website") ?? ""),
    });
    // Téléphone passé du Wi-Fi au réseau mobile, ou page ouverte la veille : nouvelle marque pour cette adresse, la saisie n'est pas perdue.
    if (!r.ok)
      return {
        done: false,
        error: r.error,
        field: r.field,
        ...(r.outcome === "expired" ? { stamp: formStamp(Date.now(), (await requestMeta()).ip) } : {}),
      };
    if (r.sent && r.mailOrganizationId) deliverAfterResponse(r.mailOrganizationId);
    return { done: true, error: null, email: r.email };
  } catch (e) {
    console.error("[inscription]", e);
    return { done: false, error: "Erreur technique : réessayez dans un instant." };
  }
}

/** SIRET tapé sur la page d'inscription : fiche de l'annuaire public (lecture seule, limitée par adresse IP). */
export async function signupSiretAction(raw: string): Promise<SiretLookupResult> {
  raw = asText(raw);
  // La recherche accepte aussi un SIREN ailleurs ; ici seul le SIRET compte, son message ne doit pas parler d'autre chose.
  if (raw && !isValidSiret(raw))
    return { ok: false, error: "Ce numéro n'est pas un SIRET : comparez-le avec votre Kbis ou une facture." };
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
  f = asForm(f);
  const email = String(f.get("email") ?? "").trim();
  if (!estAdresseMail(email))
    return { done: false, error: "Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr)." };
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

/**
 * Confirmation : le jeton du lien et le mot de passe choisi à l'inscription. Adresse confirmée : la personne est connectée tout
 * de suite et arrive sur son accueil (choix des modules). Si la connexion échoue (organisation suspendue…), la page l'invite à
 * se connecter.
 */
export async function confirmAction(token: string, password: string): Promise<ConfirmState> {
  password = asText(password);
  token = asText(token);
  if (typeof token !== "string" || !token || token.length > 256) return { result: "invalid" };
  if (typeof password !== "string" || password.length > 256) return { result: "password" };
  let session: { token: string; expiresAt: Date; userId: string } | null = null;
  try {
    const meta = await requestMeta();
    const r = await confirmSignupEmail(token, password, meta);
    if (!r.ok) return { result: r.reason };
    const l = await login(r.email, password, meta);
    if (l.ok === true) session = { token: l.token, expiresAt: l.expiresAt, userId: l.userId };
  } catch (e) {
    console.error("[inscription › confirmation]", e);
    return { result: "invalid" };
  }
  if (!session) return { result: "ok" };
  await setSessionCookie(session.token, session.expiresAt);
  await retenirAppareil(session.userId, session.token);
  redirect("/");
}
