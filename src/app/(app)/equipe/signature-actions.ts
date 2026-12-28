"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { HrDocumentError } from "@/lib/services/team/hr-documents";
import { SignatureError } from "@/lib/services/team/signatures-commun";
import { cancelSignature, resendSignature } from "@/lib/services/team/signatures";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const known = (e: unknown) =>
  e instanceof SignatureError || e instanceof HrDocumentError || e instanceof PermissionDeniedError
    ? e.message
    : e instanceof ZodError
      ? e.issues.map((i) => i.message).join(" · ")
      : null;

async function run(fn: () => Promise<unknown>, ok: string, employeeId: string): Promise<FormState> {
  try {
    await fn();
  } catch (e) {
    const m = known(e);
    if (!m) console.error("[signature]", e);
    return { status: "error", message: m ?? "Erreur technique : réessayez." };
  }
  revalidatePath(`/equipe/${employeeId}`);
  return { status: "success", message: ok };
}

export async function cancelSignatureAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  return run(
    () => cancelSignature(s.ctx, str(f, "id")),
    "Demande annulée : le lien ne fonctionne plus.",
    str(f, "employeeId"),
  );
}

export async function resendSignatureAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  return run(
    async () => {
      await resendSignature(s.ctx, str(f, "id"));
      deliverAfterResponse(s.ctx.organizationId);
    },
    "Nouveau lien envoyé par e-mail (valable 14 jours).",
    str(f, "employeeId"),
  );
}
