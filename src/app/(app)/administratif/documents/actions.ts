"use server";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { hasRegisterLine } from "@/lib/services/compliance/registers-lecture";
import { MAX_DOC_BYTES } from "@/lib/services/finance/business-docs-commun";
import { setDocumentArchived } from "@/lib/services/finance/business-docs";
import { fileProblem, readDeposit, type DepositReading } from "@/lib/services/administratif/administratif-lecture";
import { depositPiece, editDocument } from "@/lib/services/administratif/administratif-documents";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { DomainError } from "@/lib/errors";
import type { FormState } from "@/components/ui/action-form";
import { ZodError } from "zod";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError) return { status: "error", message: e.issues[0]?.message ?? "Saisie invalide." };
  if (e instanceof DomainError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[administratif documents]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}
const refresh = () => revalidatePath("/administratif", "layout");

/** Lit le document choisi pour proposer son nom et ses dates (rien n'est enregistré, rien ne sort d'ALTAIR). */
export async function readDocumentAction(f: FormData): Promise<DepositReading | null> {
  f = asForm(f);
  const s = await requirePage("documents.manage");
  const file = f.get("file");
  if (!(file instanceof File) || !file.size || file.size > MAX_DOC_BYTES) return null;
  return readDeposit(s.ctx, { fileName: file.name, bytes: await octetsRecus(file) });
}

export async function depositAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("documents.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    const file = f.get("file");
    if (!(file instanceof File) || !file.size) return { status: "error", message: "Choisissez un fichier." };
    const mode = str(f, "mode");
    try {
      const bytes = await octetsRecus(file);
      const r = await depositPiece(
        s.ctx,
        {
          establishmentId: str(f, "establishmentId"),
          piece: str(f, "piece"),
          title: str(f, "title"),
          issuedOn: str(f, "issuedOn"),
          expiresOn: str(f, "expiresOn"),
          result: str(f, "result"),
          // « remplacer:<document> » ou « suite:<document> » : la pièce peut en avoir plusieurs, la personne dit lequel.
          mode: (["ajouter", "remplacer", "suite"] as const).find((m) => mode.split(":")[0] === m) ?? null,
          replaceId: mode.split(":")[1] || null,
        },
        { fileName: file.name, bytes },
      );
      refresh();
      // « Remplir sans attendre » saute la lecture : le dernier avertissement vient ici (C05-120).
      const problem = r.duplicate ? null : await fileProblem(bytes);
      return {
        status: "success",
        message: r.noticeEnded
          ? "Document enregistré. L'ancienne date de préavis était passée, elle est retirée : indiquez la nouvelle avec « Modifier »."
          : r.duplicate
            ? "Document enregistré. Le même fichier était déjà dans ALTAIR."
            : problem === "abime"
              ? "Document enregistré, mais le fichier semble abîmé : ALTAIR n'arrive pas à l'ouvrir. Déposez une autre copie."
              : problem === "mot_de_passe"
                ? "Document enregistré, mais ce PDF demande un mot de passe : un contrôleur ne pourra pas l'ouvrir."
                : r.noted === null
                  ? "Document enregistré, mais pas son résultat : notez-le dans le registre de sécurité."
                  : r.noted === "reserves" || r.noted === "non_conforme"
                    ? "Document enregistré. Le registre de sécurité rappelle les défauts jusqu'au prochain contrôle conforme."
                    : "Document enregistré.",
      };
    } catch (e) {
      return fail(e);
    }
  });
}

export async function editDocumentAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("documents.manage");
  let noticeEnded = false;
  try {
    const other = await changedByOther(
      s.ctx,
      { entityType: "document", entityId: str(f, "id"), action: "document.update" },
      f,
    );
    if (other) return { status: "error", message: other };
    ({ noticeEnded } = await editDocument(s.ctx, str(f, "id"), {
      title: str(f, "title"),
      party: str(f, "party"),
      reference: str(f, "reference"),
      issuedOn: str(f, "issuedOn"),
      expiresOn: str(f, "expiresOn"),
      noticeOn: str(f, "noticeOn"),
      reminderDays: str(f, "reminderDays"),
      annualCost: str(f, "annualCost"),
      notes: str(f, "notes"),
    }));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return {
    status: "success",
    message: noticeEnded
      ? "Modifications enregistrées. L'ancienne date de préavis était passée, elle est retirée : indiquez la nouvelle si votre contrat en prévoit une."
      : "Modifications enregistrées.",
  };
}

export async function restoreDocumentAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("documents.manage");
  try {
    await setDocumentArchived(s.ctx, str(f, "id"), false);
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: "Document remis en place." };
}

export async function archiveDocumentAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("documents.manage");
  let noted: boolean;
  try {
    await setDocumentArchived(s.ctx, str(f, "id"), true);
    noted = await hasRegisterLine(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return {
    status: "success",
    message: noted
      ? "Document archivé. Son contrôle reste au registre de sécurité : s'il était rangé par erreur, annulez aussi sa ligne là-bas."
      : "Document archivé. Vous pouvez le remettre en place à tout moment.",
  };
}
