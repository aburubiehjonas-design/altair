"use server";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { SHEET_SECTIONS, linesOf } from "@/lib/administratif/job-sheets";
import {
  archiveJobSheet,
  restoreJobSheet,
  createMissingSheets,
  importJobSheet,
  leftText,
  saveJobSheet,
  sendJobSheet,
  sendJobSheetToAll,
} from "@/lib/services/administratif/administratif-postes";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { pluriel } from "@/lib/format/pluriel";
import { DomainError } from "@/lib/errors";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError) return { status: "error", message: e.issues[0]?.message ?? "Saisie invalide." };
  if (e instanceof DomainError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[administratif postes]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}
const refresh = () => revalidatePath("/administratif", "layout");

/** Fiche écrite, ou importée en PDF quand un fichier est joint. */
export async function saveSheetAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("compliance.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    const id = str(f, "id") || null;
    const est = str(f, "establishmentId");
    const base = {
      establishmentId: est,
      title: str(f, "title"),
      team: str(f, "team"),
      positions: [...new Set(f.getAll("positions").map(String))],
    };
    let saved: { id: string; cancelled: number };
    try {
      const other =
        (await changedByOther(s.ctx, { entityType: "job_sheet", entityId: id ?? "", action: "job_sheet.update" }, f)) ??
        (await changedByOther(s.ctx, { entityType: "job_sheet", entityId: id ?? "", action: "job_sheet.import" }, f));
      if (other) return { status: "error", message: other };
      const file = f.get("file");
      if (str(f, "mode") === "pdf" && (!id || (file instanceof File && file.size))) {
        if (!(file instanceof File) || !file.size)
          return { status: "error", message: "Choisissez le PDF de la fiche." };
        saved = await importJobSheet(s.ctx, base, { fileName: file.name, bytes: await octetsRecus(file) }, id);
      } else {
        saved = await saveJobSheet(
          s.ctx,
          {
            ...base,
            mission: str(f, "mission"),
            sections: Object.fromEntries(SHEET_SECTIONS.map((x) => [x.code, linesOf(str(f, x.code))])),
          },
          id,
        );
      }
    } catch (e) {
      return fail(e);
    }
    refresh();
    redirect(`/administratif/postes/${saved.id}?e=${est}&ok=1${saved.cancelled ? `&annulees=${saved.cancelled}` : ""}`);
  });
}

export async function createMissingAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("compliance.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    try {
      const made = await createMissingSheets(s.ctx, str(f, "establishmentId"));
      refresh();
      return made.length
        ? {
            status: "success",
            message: `${pluriel(made.length, "fiche créée", "fiches créées")} : relisez-les avant de les envoyer.`,
          }
        : { status: "error", message: "Aucun modèle pour ces postes : écrivez la fiche." };
    } catch (e) {
      return fail(e);
    }
  });
}

export async function sendSheetAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    const employee = str(f, "employeeId");
    try {
      if (employee) {
        await sendJobSheet(s.ctx, str(f, "id"), employee);
        deliverAfterResponse(s.ctx.organizationId);
        refresh();
        return { status: "success", message: "Fiche envoyée à signer." };
      }
      const r = await sendJobSheetToAll(s.ctx, str(f, "id"));
      deliverAfterResponse(s.ctx.organizationId);
      refresh();
      const skipped = r.noMail.length ? ` Sans e-mail sur leur fiche : ${r.noMail.join(", ")}.` : "";
      return r.sent
        ? {
            status: "success",
            message: `${pluriel(r.sent, "fiche envoyée", "fiches envoyées")} à signer.${leftText(r)}${skipped}`,
          }
        : { status: "error", message: `Rien à envoyer.${skipped}` };
    } catch (e) {
      return fail(e);
    }
  });
}

export async function archiveSheetAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("compliance.manage");
  try {
    await archiveJobSheet(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  redirect(`/administratif/postes?e=${str(f, "establishmentId")}`);
}

export async function restoreSheetAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("compliance.manage");
  try {
    const { title } = await restoreJobSheet(s.ctx, str(f, "id"));
    refresh();
    return { status: "success", message: `La fiche « ${title} » est de retour.` };
  } catch (e) {
    return fail(e);
  }
}
