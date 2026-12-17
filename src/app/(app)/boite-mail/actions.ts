"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { DocError } from "@/lib/services/finance/business-docs";
import { MaintenanceError } from "@/lib/services/compliance/maintenance";
import { GmailError } from "@/lib/mail/gmail-api";
import {
  MailboxError,
  attachMailDocumentToIssue,
  disconnectMailAccount,
  fileMailDocument,
  ignoreMailDocument,
  syncMailAccountNow,
  verifyMailDocument,
} from "@/lib/services/core/mailbox";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function toError(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (
    e instanceof MailboxError ||
    e instanceof GmailError ||
    e instanceof DocError ||
    e instanceof MaintenanceError ||
    e instanceof PermissionDeniedError
  )
    return { status: "error", message: e.message };
  console.error("[boîte mail]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
async function run(fn: (ctx: Awaited<ReturnType<typeof requirePage>>["ctx"]) => Promise<string>): Promise<FormState> {
  const s = await requirePage("mail.manage");
  let message: string;
  try {
    message = await fn(s.ctx);
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/boite-mail", "layout");
  return { status: "success", message };
}

export async function syncNowAction(_p: FormState, f: FormData): Promise<FormState> {
  return run(async (ctx) => {
    const r = await syncMailAccountNow(ctx, str(f, "id"));
    return r.messages
      ? `${pluriel(r.messages, "nouvel e-mail", "nouveaux e-mails")}, ${pluriel(r.invoices, "facture repérée")}.`
      : "Aucun nouvel e-mail.";
  });
}
export async function disconnectAction(_p: FormState, f: FormData): Promise<FormState> {
  return run(async (ctx) => {
    const r = await disconnectMailAccount(ctx, str(f, "id"));
    return `Boîte ${r.email} retirée : ${pluriel(r.messagesDeleted, "e-mail effacé")} d'ALTAIR (rien n'a été touché dans Gmail).`;
  });
}
export async function verifyAction(_p: FormState, f: FormData): Promise<FormState> {
  return run(async (ctx) => {
    const m = await verifyMailDocument(ctx, str(f, "id"), {
      establishmentId: str(f, "establishmentId"),
      kind: str(f, "kind") as "facture",
      supplierName: str(f, "supplierName"),
      invoiceNumber: str(f, "invoiceNumber"),
      invoiceDate: str(f, "invoiceDate"),
      amountHt: str(f, "amountHt"),
      amountTtc: str(f, "amountTtc"),
    });
    return m.reason
      ? `Pièce vérifiée. Rapprochement : ${m.reason}.`
      : "Pièce vérifiée. Aucun rapprochement trouvé (ni Pennylane, ni fournisseur, ni panne).";
  });
}
export async function ignoreAction(_p: FormState, f: FormData): Promise<FormState> {
  return run(async (ctx) => {
    await ignoreMailDocument(ctx, str(f, "id"));
    return "C'est noté.";
  });
}
export async function fileAction(_p: FormState, f: FormData): Promise<FormState> {
  return run(async (ctx) => {
    await fileMailDocument(ctx, str(f, "id"), {
      establishmentId: str(f, "establishmentId"),
      category: str(f, "category"),
      title: str(f, "title"),
      expiresOn: str(f, "expiresOn") || null,
    });
    return "Pièce classée dans Documents.";
  });
}
export async function attachIssueAction(_p: FormState, f: FormData): Promise<FormState> {
  return run(async (ctx) => {
    await attachMailDocumentToIssue(ctx, str(f, "id"), str(f, "issueId"));
    return "Facture rattachée à la panne (Maintenance).";
  });
}
