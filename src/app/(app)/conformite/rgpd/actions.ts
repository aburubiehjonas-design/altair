"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { PrivacyError, createPrivacyRequest, updatePrivacyRequest } from "@/lib/services/compliance/privacy";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof PrivacyError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[rgpd]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}

export async function createPrivacyRequestAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("privacy.manage");
  const kind = str(f, "subjectKind");
  try {
    await createPrivacyRequest(s.ctx, {
      subjectKind: kind as never,
      employeeId: kind === "salarie" ? str(f, "employeeId") : null,
      customerId: kind === "client" ? str(f, "customerId") : null,
      subjectLabel: str(f, "subjectLabel"),
      establishmentId: str(f, "establishmentId") || null,
      requestType: str(f, "requestType") as never,
      channel: str(f, "channel") as never,
      receivedOn: str(f, "receivedOn"),
      targetOn: str(f, "targetOn"),
    });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/conformite/rgpd");
  return { status: "success", message: "Demande enregistrée dans le registre." };
}

export async function updatePrivacyRequestAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("privacy.manage");
  try {
    await updatePrivacyRequest(s.ctx, str(f, "id"), {
      status: str(f, "status") as never,
      respondedOn: str(f, "respondedOn"),
      outcome: str(f, "outcome"),
      targetOn: str(f, "targetOn"),
    });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/conformite/rgpd");
  return { status: "success", message: "Demande mise à jour." };
}
