"use server";
import { quietAction } from "@/lib/actions/quiet";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { DOC_OPTION_KEYS, HrDocumentError } from "@/lib/services/hr-documents";
import { SignatureError, cancelSignature, requestSignature, resendSignature } from "@/lib/services/signatures";
import type { HrDocKind } from "@/lib/team/documents";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const OPTION_KEYS = DOC_OPTION_KEYS;
const known = (e: unknown) => e instanceof SignatureError || e instanceof HrDocumentError || e instanceof PermissionDeniedError ? e.message
  : e instanceof ZodError ? e.issues.map((i) => i.message).join(" · ") : null;

/** Formulaire classique (aussi utilisé comme formAction du formulaire de saisie) : retour sur l'onglet Documents avec le résultat. */
export async function sendForSignatureAction(f: FormData) {
  return quietAction("sendForSignatureAction", async () => {
    const s = await requirePage("team.manage");
    const employeeId = str(f, "employeeId");
    if (!/^[0-9a-f-]{36}$/i.test(employeeId)) redirect("/equipe");
    let error: string | null = null;
    try {
      const options = Object.fromEntries(OPTION_KEYS.map((k) => [k, f.get(k) ? str(f, k) : undefined]));
      await requestSignature(s.ctx, employeeId, str(f, "type") as HrDocKind, str(f, "c") || null, options);
      deliverAfterResponse(s.ctx.organizationId);
    } catch (e) {
      error = known(e);
      if (!error) { console.error("[signature] envoi", e); error = "Erreur technique : rien n'a été envoyé."; }
    }
    revalidatePath(`/equipe/${employeeId}`);
    redirect(`/equipe/${employeeId}?onglet=documents&${error ? `erreur=${encodeURIComponent(error)}` : "signature=envoyee"}#signatures`);
  });
}

async function run(fn: () => Promise<unknown>, ok: string, employeeId: string): Promise<FormState> {
  try { await fn(); } catch (e) {
    const m = known(e);
    if (!m) console.error("[signature]", e);
    return { status: "error", message: m ?? "Erreur technique : réessayez." };
  }
  revalidatePath(`/equipe/${employeeId}`);
  return { status: "success", message: ok };
}

export async function cancelSignatureAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("team.manage");
  return run(() => cancelSignature(s.ctx, str(f, "id")), "Demande annulée : le lien ne fonctionne plus.", str(f, "employeeId"));
}

export async function resendSignatureAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("team.manage");
  return run(async () => { await resendSignature(s.ctx, str(f, "id")); deliverAfterResponse(s.ctx.organizationId); }, "Nouveau lien envoyé par e-mail (valable 14 jours).", str(f, "employeeId"));
}
