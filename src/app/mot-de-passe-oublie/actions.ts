"use server";
import { after } from "next/server";
import { estIdentifiant } from "@/lib/format/adresse-mail";
import { requestMeta } from "@/lib/auth/session";
import { withoutTenant } from "@/lib/db/tenant";
import { requestPasswordReset } from "@/lib/services/account/password-reset";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { asForm } from "@/lib/web/action-args";

export type ForgotState = { done: boolean; error: string | null };

/**
 * Même réponse que le compte existe ou non : on ne révèle jamais si une adresse est inscrite. Tout le travail (chercher le
 * compte, préparer le lien) se fait donc après la réponse (C13-197).
 */
export async function forgotAction(_p: ForgotState, f: FormData): Promise<ForgotState> {
  f = asForm(f);
  const email = String(f.get("email") ?? "").trim();
  if (!estIdentifiant(email))
    return { done: false, error: "Tapez votre e-mail en entier (ex. nom@exemple.fr), ou votre nom d'utilisateur." };
  const meta = await requestMeta();
  after(() =>
    withoutTenant(async () => {
      try {
        const r = await requestPasswordReset(email, meta);
        if (r.sent && r.organizationId) deliverAfterResponse(r.organizationId);
      } catch (e) {
        console.error("[mot de passe oublié]", e);
      }
    }),
  );
  return { done: true, error: null };
}
