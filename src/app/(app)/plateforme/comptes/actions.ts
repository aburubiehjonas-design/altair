"use server";
import { notFound } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requestMeta, requirePage } from "@/lib/auth/session";
import { closeAccountSessions, sendAccountResetLink, unlockAccount } from "@/lib/services/platform/platform-accounts";
import { PlatformAccessError, PlatformActionError, isPlatformAdmin } from "@/lib/services/platform/platform";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";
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
  if (e instanceof PlatformActionError) return { status: "error", message: e.message };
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

export async function sendAccountResetLinkAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  return uneSeuleFois(f, a.userId, async () => {
    try {
      const r = await sendAccountResetLink(a.userId, String(f.get("userId") ?? ""), a.meta);
      if (r.mailOrganizationId) deliverAfterResponse(r.mailOrganizationId);
      return r.sent
        ? { status: "success", message: "Lien envoyé à la personne par e-mail. Il est valable 1 heure." }
        : {
            status: "error",
            message:
              "Aucun e-mail n'est parti : déjà 3 liens demandés dans l'heure, ou aucune boîte d'envoi pour ce restaurant. Son administrateur peut lui donner un lien dans Réglages › Équipe et accès.",
          };
    } catch (e) {
      return fail(e);
    }
  });
}
