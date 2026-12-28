"use server";
import { notFound } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requestMeta, requirePage } from "@/lib/auth/session";
import {
  closeAccountSessions,
  correctAccountEmail,
  sendAccountResetLink,
  unlockAccount,
  type LienNonParti,
} from "@/lib/services/platform/platform-accounts";
import { PlatformAccessError, PlatformActionError, isPlatformAdmin } from "@/lib/services/platform/platform";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";
import { resendVerificationByAltair } from "@/lib/services/account/signup";
import { AccountError } from "@/lib/services/account/account";
import { adminCodeError } from "../admin-code";
import { asForm } from "@/lib/web/action-args";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { deliverAfterResponse } from "@/lib/web/mail-after";

async function admin() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  return { userId: s.user.id, meta: await requestMeta() };
}

function fail(e: unknown): FormState {
  if (e instanceof PlatformAccessError) notFound();
  if (e instanceof PlatformActionError || e instanceof AccountError) return { status: "error", message: e.message };
  console.error("[plateforme, comptes]", e);
  return { status: "error", message: "Erreur technique : rien n'a été modifié." };
}

export async function unlockAccountAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  try {
    const r = await unlockAccount(a.userId, String(f.get("userId") ?? ""), a.meta);
    revalidatePath("/plateforme/comptes");
    return {
      status: "success",
      message: r.wasLocked
        ? "Connexion débloquée : la personne peut réessayer avec son mot de passe habituel."
        : "Ce compte n'est plus bloqué.",
    };
  } catch (e) {
    return fail(e);
  }
}

export async function closeAccountSessionsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  try {
    const r = await closeAccountSessions(a.userId, String(f.get("userId") ?? ""), a.meta);
    revalidatePath("/plateforme/comptes");
    return {
      status: "success",
      message: r.closed
        ? `${pluriel(r.closed, "connexion fermée", "connexions fermées")}. La personne se reconnecte avec son mot de passe.`
        : "Cette personne n'était connectée nulle part.",
    };
  } catch (e) {
    return fail(e);
  }
}

const LIEN_NON_PARTI = "Trop de liens dans l'heure, ou aucune boîte d'envoi : réessayez dans une heure.";

export async function resendConfirmationAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  return uneSeuleFois(f, a.userId, async () => {
    try {
      const r = await resendVerificationByAltair(a.userId, String(f.get("userId") ?? ""), a.meta);
      if (r.mailOrganizationId) deliverAfterResponse(r.mailOrganizationId);
      return r.sent
        ? { status: "success", message: "Lien de confirmation renvoyé. L'ancien lien ne marche plus." }
        : { status: "error", message: `Aucun e-mail n'est parti. ${LIEN_NON_PARTI}` };
    } catch (e) {
      return fail(e);
    }
  });
}

export async function correctAccountEmailAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  return uneSeuleFois(f, a.userId, async () => {
    const refused = await adminCodeError(a.userId, f, a.meta);
    if (refused) return refused;
    try {
      const r = await correctAccountEmail(
        a.userId,
        String(f.get("userId") ?? ""),
        { email: String(f.get("email") ?? ""), reason: String(f.get("motif") ?? "") },
        a.meta,
      );
      if (r.mailOrganizationId) deliverAfterResponse(r.mailOrganizationId);
      revalidatePath("/plateforme/comptes");
      return {
        status: "success",
        message:
          r.confirmation === null
            ? `La personne se connecte maintenant avec ${r.email}. Vous pouvez lui envoyer un lien de mot de passe.`
            : r.confirmation
              ? `Adresse corrigée. Le lien de confirmation part à ${r.email}, avec le mot de passe choisi à l'inscription.`
              : `Adresse corrigée, mais le lien de confirmation n'est pas parti. ${LIEN_NON_PARTI}`,
      };
    } catch (e) {
      return fail(e);
    }
  });
}

const POURQUOI: Record<LienNonParti, string> = {
  suspendu: "Son restaurant est suspendu : réactivez-le d'abord, sinon la personne ne pourrait pas se connecter.",
  jamais:
    "Cette personne ne s'est jamais connectée : son restaurant lui renvoie son lien d'invitation, dans Réglages › Équipe et accès.",
  limite: "Déjà 3 liens demandés dans l'heure : le dernier reçu marche encore. Sinon, réessayez dans une heure.",
  boite:
    "La boîte d'envoi d'ALTAIR n'est pas disponible, ou a déjà beaucoup envoyé dans l'heure : réessayez dans une heure.",
};

export async function sendAccountResetLinkAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  return uneSeuleFois(f, a.userId, async () => {
    try {
      const r = await sendAccountResetLink(a.userId, String(f.get("userId") ?? ""), a.meta);
      if (r.sent && r.mailOrganizationId) deliverAfterResponse(r.mailOrganizationId);
      return r.sent
        ? { status: "success", message: "Lien envoyé à la personne par e-mail. Il est valable 1 heure." }
        : { status: "error", message: `Aucun e-mail n'est parti. ${POURQUOI[r.pourquoi]}` };
    } catch (e) {
      return fail(e);
    }
  });
}
