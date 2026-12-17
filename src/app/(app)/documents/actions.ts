"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  DocError,
  addDocumentDetailed,
  renewDocumentDetailed,
  setDocumentArchived,
  updateDocumentDetailed,
  type DocFile,
  type DocInput,
  type DuplicateInfo,
} from "@/lib/services/finance/business-docs";
import { depositChecklistFile } from "@/lib/services/compliance/document-checklist";
import { todayParis } from "@/lib/web/scope";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof DocError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[documents]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
async function fileOf(f: FormData): Promise<DocFile | null> {
  const file = f.get("file");
  return file instanceof File && file.size > 0
    ? { fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }
    : null;
}
const input = (f: FormData): DocInput => ({
  establishmentId: str(f, "establishmentId"),
  category: str(f, "category"),
  title: str(f, "title"),
  party: str(f, "party"),
  reference: str(f, "reference"),
  issuedOn: str(f, "issuedOn"),
  expiresOn: str(f, "expiresOn"),
  reminderDays: str(f, "reminderDays") || undefined,
  annualCost: str(f, "annualCost"),
  notes: str(f, "notes"),
  noticeOn: str(f, "noticeOn"), // "" = « Selon la catégorie » (le niveau de la catégorie s'applique, y compris en modification).
  sensitivity: str(f, "sensitivity") as DocInput["sensitivity"],
});
/** Message du doublon exact (jamais bloquant). L'adresse de redirection ne change pas : la fiche relit le doublon en base. */
const dupNote = (d: DuplicateInfo) =>
  !d
    ? ""
    : "hidden" in d
      ? " Ce fichier est identique à un document que vous ne pouvez pas consulter."
      : ` Ce fichier est identique à « ${d.title} ».`;
const refresh = () => {
  revalidatePath("/documents", "layout");
  revalidatePath("/alertes");
};

export async function addDocumentAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("documents.manage");
  let id: string;
  try {
    id = (await addDocumentDetailed(s.ctx, input(f), await fileOf(f))).id;
  } catch (e) {
    return fail(e);
  }
  refresh();
  redirect(`/documents/${id}?ok=1`);
}

export async function updateDocumentAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("documents.manage");
  let r: Awaited<ReturnType<typeof updateDocumentDetailed>>;
  try {
    r = await updateDocumentDetailed(s.ctx, str(f, "id"), input(f), await fileOf(f));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return {
    status: "success",
    message: `Document enregistré.${r.versionId ? " L'ancien fichier est gardé dans « Fichiers remplacés »." : ""}${dupNote(r.duplicate)}`,
  };
}

export async function renewDocumentAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("documents.manage");
  let id: string;
  try {
    id = (
      await renewDocumentDetailed(
        s.ctx,
        str(f, "id"),
        {
          issuedOn: str(f, "issuedOn") || null,
          expiresOn: str(f, "expiresOn"),
          annualCost: str(f, "annualCost") || null,
          reference: str(f, "reference") || null,
          noticeOn: str(f, "noticeOn") || null,
        },
        await fileOf(f),
      )
    ).id;
  } catch (e) {
    return fail(e);
  }
  refresh();
  redirect(`/documents/${id}?renouvele=1`);
}

export async function archiveDocumentAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("documents.manage");
  const archived = str(f, "archived") === "1";
  try {
    await setDocumentArchived(s.ctx, str(f, "id"), archived);
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: archived ? "Document archivé." : "Document rétabli." };
}

/** Dépôt d'un fichier sur une ligne de « Pièces de l'établissement » (glisser-déposer ou choix du fichier). */
export async function depositChecklistAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("documents.manage");
  const file = await fileOf(f);
  if (!file) return { status: "error", message: "Choisissez un fichier (PDF ou photo)." };
  try {
    const r = await depositChecklistFile(
      s.ctx,
      {
        establishmentId: str(f, "establishmentId"),
        slot: str(f, "slot"),
        fileName: file.fileName,
        bytes: file.bytes,
        expiresOn: str(f, "expiresOn") || null,
      },
      todayParis(),
    );
    refresh();
    revalidatePath("/conformite", "layout");
    const due = r.expiresOn
      ? `échéance le ${r.expiresOn.split("-").reverse().join("/")}${r.dateSource === "document" ? " (lue dans le document, à vérifier)" : ""}`
      : r.readable
        ? "aucune échéance trouvée dans le document : ajoutez-la si elle existe"
        : "photo ou scan : ajoutez l'échéance si elle existe";
    return {
      status: "success",
      message: `${r.renewed ? "Renouvelé" : "Enregistré"} : ${due}.${r.linked ? " Justificatif rangé dans Conformité." : ""}${dupNote(r.duplicate)}`,
    };
  } catch (e) {
    return fail(e);
  }
}
