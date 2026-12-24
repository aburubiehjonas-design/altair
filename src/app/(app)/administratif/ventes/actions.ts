"use server";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  moveStep,
  redrawQuiz,
  removeQuestion,
  removeStep,
  saveQuestion,
  saveQuizSettings,
  saveStep,
  sendQuizNotes,
} from "@/lib/services/administratif/administratif-ventes";
import { leftText } from "@/lib/services/administratif/administratif-postes";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { pluriel } from "@/lib/format/pluriel";
import { DomainError } from "@/lib/errors";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
/** Le retrait d'une étape ou d'une question peut laisser un QCM activé sans assez de questions : on le dit tout de suite. */
const shortText = (r: { short: boolean }) =>
  r.short
    ? " Attention : il n'y a plus assez de questions, le QCM ne s'ouvre plus. Ajoutez une étape ou une question."
    : "";
const stopIf = (other: string | null) => {
  if (other) throw new DomainError(other);
};
async function run(
  permission: "compliance.manage" | "team.manage",
  fn: (ctx: Awaited<ReturnType<typeof requirePage>>["ctx"]) => Promise<string>,
): Promise<FormState> {
  const s = await requirePage(permission);
  try {
    const message = await fn(s.ctx);
    revalidatePath("/administratif", "layout");
    return { status: "success", message };
  } catch (e) {
    if (e instanceof ZodError) return { status: "error", message: e.issues[0]?.message ?? "Saisie invalide." };
    if (e instanceof DomainError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[administratif ventes]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
}

export async function saveStepAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const id = str(f, "id") || null;
  return run("compliance.manage", (ctx) =>
    uneSeuleFois(f, ctx.userId, async () => {
      stopIf(
        id &&
          (await changedByOther(
            ctx,
            {
              entityType: "sales_guide",
              entityId: str(f, "establishmentId"),
              action: "sales_guide.step",
              part: { key: "id", value: id },
              label: "cette étape",
            },
            f,
          )),
      );
      const r = await saveStep(
        ctx,
        str(f, "establishmentId"),
        {
          title: str(f, "title"),
          timing: str(f, "timing"),
          instruction: str(f, "instruction"),
          phrase: str(f, "phrase"),
        },
        id,
      );
      return (id ? "Étape modifiée." : "Étape ajoutée.") + shortText(r);
    }),
  );
}
export async function moveStepAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("compliance.manage", async (ctx) => {
    await moveStep(ctx, str(f, "establishmentId"), str(f, "id"), str(f, "by") === "-1" ? -1 : 1);
    return "Ordre des étapes changé.";
  });
}
export async function removeStepAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("compliance.manage", async (ctx) => {
    const r = await removeStep(ctx, str(f, "establishmentId"), str(f, "id"));
    return "Étape retirée." + shortText(r);
  });
}

export async function saveQuizAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const enable = str(f, "enable") === "1";
  return run("compliance.manage", async (ctx) => {
    if (enable)
      stopIf(
        await changedByOther(
          ctx,
          {
            entityType: "sales_guide",
            entityId: str(f, "establishmentId"),
            action: "sales_quiz.settings",
            label: "les réglages du QCM",
          },
          f,
        ),
      );
    await saveQuizSettings(
      ctx,
      str(f, "establishmentId"),
      { size: str(f, "size"), days: f.getAll("days").map(String), positions: f.getAll("positions").map(String) },
      enable,
    );
    return enable ? "QCM activé et réglages enregistrés." : "QCM arrêté.";
  });
}
export async function redrawAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("compliance.manage", async (ctx) => {
    await redrawQuiz(ctx, str(f, "establishmentId"));
    return "Nouvelles questions tirées.";
  });
}
export async function saveQuestionAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("compliance.manage", (ctx) =>
    uneSeuleFois(f, ctx.userId, async () => {
      const key = str(f, "key") || null;
      stopIf(
        key &&
          (await changedByOther(
            ctx,
            {
              entityType: "sales_guide",
              entityId: str(f, "establishmentId"),
              action: "sales_quiz.question",
              part: { key: "id", value: key },
              label: "cette question",
            },
            f,
          )),
      );
      await saveQuestion(
        ctx,
        str(f, "establishmentId"),
        { text: str(f, "text"), stepId: str(f, "stepId") || null, answers: f.getAll("answers").map(String) },
        key,
      );
      return key ? "Question modifiée." : "Question ajoutée : elle passera en premier.";
    }),
  );
}
export async function removeQuestionAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("compliance.manage", async (ctx) => {
    const r = await removeQuestion(ctx, str(f, "establishmentId"), str(f, "key"));
    return "Question retirée." + shortText(r);
  });
}
export async function sendNotesAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("team.manage", (ctx) =>
    uneSeuleFois(f, ctx.userId, async () => {
      const { sent, noMail, ...rest } = await sendQuizNotes(ctx, str(f, "establishmentId"));
      if (sent) deliverAfterResponse(ctx.organizationId);
      const missing = noMail.length ? ` E-mail manquant sur la fiche : ${noMail.join(", ")}.` : "";
      return (
        (sent ? `Note envoyée à ${pluriel(sent, "salarié")}.` : "Aucune note à envoyer.") + leftText(rest) + missing
      );
    }),
  );
}
