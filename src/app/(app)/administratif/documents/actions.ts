"use server";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { guessDocument, type DocumentGuess } from "@/lib/administratif/read-document";
import { pdfText } from "@/lib/business-docs/date-detect";
import { MAX_DOC_BYTES, setDocumentArchived } from "@/lib/services/finance/business-docs";
import { depositPiece, setDocumentDates } from "@/lib/services/administratif/administratif-documents";
import { DomainError } from "@/lib/errors";
import type { FormState } from "@/components/ui/action-form";
import { ZodError } from "zod";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError) return { status: "error", message: e.issues[0]?.message ?? "Saisie invalide." };
  if (e instanceof DomainError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[administratif documents]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
const refresh = () => revalidatePath("/administratif", "layout");

/** Lit le document choisi pour proposer son nom et ses dates (rien n'est enregistré, rien ne sort d'ALTAIR). */
export async function readDocumentAction(f: FormData): Promise<DocumentGuess> {
  f = asForm(f);
  await requirePage("documents.manage");
  const file = f.get("file");
  if (!(file instanceof File) || !file.size || file.size > MAX_DOC_BYTES)
    return { piece: null, issuedOn: null, expiresOn: null };
  try {
    return guessDocument(pdfText(new Uint8Array(await file.arrayBuffer())), file.name);
  } catch {
    return guessDocument("", file.name);
  }
}

export async function depositAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("documents.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    const file = f.get("file");
    if (!(file instanceof File) || !file.size) return { status: "error", message: "Choisissez un fichier." };
    const mode = str(f, "mode");
    try {
      const r = await depositPiece(
        s.ctx,
        {
          establishmentId: str(f, "establishmentId"),
          piece: str(f, "piece"),
          title: str(f, "title"),
          issuedOn: str(f, "issuedOn"),
          expiresOn: str(f, "expiresOn"),
          mode: mode === "ajouter" || mode === "remplacer" ? mode : null,
        },
        { fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()) },
      );
      refresh();
      return {
        status: "success",
        message: r.duplicate ? "Document enregistré. Le même fichier était déjà dans ALTAIR." : "Document enregistré.",
      };
    } catch (e) {
      return fail(e);
    }
  });
}

export async function saveDatesAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("documents.manage");
  try {
    await setDocumentDates(s.ctx, str(f, "id"), { issuedOn: str(f, "issuedOn"), expiresOn: str(f, "expiresOn") });
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: "Dates enregistrées." };
}

export async function archiveDocumentAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("documents.manage");
  try {
    await setDocumentArchived(s.ctx, str(f, "id"), true);
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: "Document archivé." };
}
