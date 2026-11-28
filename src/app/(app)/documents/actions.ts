"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { DocError, addDocument, renewDocument, setDocumentArchived, updateDocument, type DocFile, type DocInput } from "@/lib/services/business-docs";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError) return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof DocError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[documents]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
async function fileOf(f: FormData): Promise<DocFile | null> {
  const file = f.get("file");
  return file instanceof File && file.size > 0 ? { fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()) } : null;
}
const input = (f: FormData): DocInput => ({
  establishmentId: str(f, "establishmentId"), category: str(f, "category"), title: str(f, "title"), party: str(f, "party"), reference: str(f, "reference"),
  issuedOn: str(f, "issuedOn"), expiresOn: str(f, "expiresOn"), reminderDays: str(f, "reminderDays") || undefined, annualCost: str(f, "annualCost"), notes: str(f, "notes"),
});
const refresh = () => { revalidatePath("/documents", "layout"); revalidatePath("/alertes"); };

export async function addDocumentAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("documents.manage");
  let id: string;
  try { id = await addDocument(s.ctx, input(f), await fileOf(f)); } catch (e) { return fail(e); }
  refresh();
  redirect(`/documents/${id}?ok=1`);
}

export async function updateDocumentAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("documents.manage");
  try { await updateDocument(s.ctx, str(f, "id"), input(f), await fileOf(f)); } catch (e) { return fail(e); }
  refresh();
  return { status: "success", message: "Document enregistré." };
}

export async function renewDocumentAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("documents.manage");
  let id: string;
  try { id = await renewDocument(s.ctx, str(f, "id"), { issuedOn: str(f, "issuedOn") || null, expiresOn: str(f, "expiresOn"), annualCost: str(f, "annualCost") || null, reference: str(f, "reference") || null }, await fileOf(f)); } catch (e) { return fail(e); }
  refresh();
  redirect(`/documents/${id}?renouvele=1`);
}

export async function archiveDocumentAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("documents.manage");
  const archived = str(f, "archived") === "1";
  try { await setDocumentArchived(s.ctx, str(f, "id"), archived); } catch (e) { return fail(e); }
  refresh();
  return { status: "success", message: archived ? "Document archivé." : "Document rétabli." };
}
