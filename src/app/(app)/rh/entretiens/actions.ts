"use server";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { DomainError } from "@/lib/errors";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { DrawnSignatureError, parseDrawnSignature } from "@/lib/documents/drawn-signature";
import {
  TalentError,
  cancelReview,
  fileSignedReview,
  planReview,
  saveReviewSheet,
  signReviewSheet,
  startReviewNow,
  type ReviewSheetInput,
} from "@/lib/services/team/team-development";
import { SpaceError } from "@/lib/services/team/employee-commun";
import { reviewReportPdf } from "@/lib/team/review-pdf";
import type { ReviewKind } from "@/lib/team/development";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";
import { messageSigne } from "@/lib/web/message-signe";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const PATHS = ["/rh", "/rh/entretiens"];

async function run(
  fn: (ctx: Awaited<ReturnType<typeof requirePage>>["ctx"]) => Promise<string>,
  paths: string[],
): Promise<FormState> {
  const s = await requirePage("team.manage");
  let message: string;
  try {
    message = await fn(s.ctx);
  } catch (e) {
    if (e instanceof ZodError)
      return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
    if (
      e instanceof TalentError ||
      e instanceof SpaceError ||
      e instanceof DrawnSignatureError ||
      e instanceof PermissionDeniedError
    )
      return { status: "error", message: e.message };
    console.error("[rh entretiens]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
  for (const p of paths) revalidatePath(p);
  return { status: "success", message };
}

const kindOf = (f: FormData): ReviewKind => (str(f, "kind") === "etat_des_lieux" ? "etat_des_lieux" : "professionnel");

/** Planifier un entretien à une date. */
export async function planInterviewAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(async (ctx) => {
    await planReview(ctx, {
      employeeId: str(f, "employeeId"),
      kind: kindOf(f),
      scheduledOn: str(f, "scheduledOn"),
      reviewerId: str(f, "reviewerId") || ctx.userId,
    });
    return "Entretien planifié.";
  }, PATHS);
}

export async function cancelInterviewAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(async (ctx) => {
    await cancelReview(ctx, str(f, "id"));
    return "Entretien annulé.";
  }, PATHS);
}

/** Commencer l'entretien maintenant : ouvre la fiche à remplir et signer. */
export async function startInterviewAction(f: FormData) {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const est = str(f, "e");
  let id: string;
  try {
    id = await startReviewNow(s.ctx, str(f, "employeeId"), kindOf(f));
  } catch (e) {
    if (!(e instanceof DomainError)) console.error("[rh entretiens] début", e);
    redirect(
      `/rh/entretiens?${est ? `e=${est}&` : ""}erreur=${encodeURIComponent(messageSigne(s.user.id, e instanceof DomainError ? e.message : "Erreur technique : réessayez."))}`,
    );
  }
  revalidatePath("/rh/entretiens");
  redirect(`/rh/entretiens/${id}${est ? `?e=${est}` : ""}`);
}

function sheetOf(f: FormData): ReviewSheetInput {
  return {
    competences: str(f, "competences"),
    career: str(f, "career"),
    trainingWishes: str(f, "trainingWishes"),
    evolutionWishes: str(f, "evolutionWishes"),
    employeeComment: str(f, "employeeComment"),
    summary: str(f, "summary"),
    checks: {
      cpf: f.get("cpf") === "on",
      formation: f.get("formation") === "on",
      certification: f.get("certification") === "on",
      progression: f.get("progression") === "on",
    },
  };
}

/** Fiche : « Enregistrer » (brouillon) ou « Signer et ranger » (bouton intent=sign). */
export async function interviewSheetAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const id = str(f, "id");
  return run(
    async (ctx) => {
      const autre = await changedByOther(
        ctx,
        { entityType: "employee_review", entityId: id, action: "review.sheet.save" },
        f,
      );
      if (autre) throw new TalentError(autre);
      if (str(f, "intent") !== "sign") {
        await saveReviewSheet(ctx, id, sheetOf(f));
        return "Fiche enregistrée (pas encore signée).";
      }
      const sig = {
        employee: parseDrawnSignature(str(f, "employeeSignature")),
        reviewer: parseDrawnSignature(str(f, "reviewerSignature")),
      };
      await signReviewSheet(ctx, id, sheetOf(f), sig, reviewReportPdf);
      return "Fiche signée et rangée dans le dossier du salarié (Documents).";
    },
    [...PATHS, `/rh/entretiens/${id}`],
  );
}

/** Fiche signée restée sans son PDF : le fabriquer et le ranger. */
export async function fileInterviewPdfAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const id = str(f, "id");
  return run(
    async (ctx) => {
      await fileSignedReview(ctx, id, reviewReportPdf);
      return "PDF signé rangé dans le dossier du salarié (Documents).";
    },
    [...PATHS, `/rh/entretiens/${id}`],
  );
}
