"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { TaskError, cancelCompletion, completeTask, saveTask, setTaskArchived } from "@/lib/services/steering/tasks";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
/** « Pour » : vide = toute l'équipe, « team:Cuisine » = une équipe du planning, sinon une personne. */
const whoFor = (v: string) =>
  v.startsWith("team:") ? { assigneeUserId: "", team: v.slice(5) } : { assigneeUserId: v, team: "" };
async function run(
  perm: "tasks.do" | "tasks.manage",
  fn: (ctx: Awaited<ReturnType<typeof requirePage>>["ctx"]) => Promise<string>,
): Promise<FormState> {
  const s = await requirePage(perm);
  let message: string;
  try {
    message = await fn(s.ctx);
  } catch (e) {
    if (e instanceof ZodError)
      return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
    if (e instanceof TaskError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[taches]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
  }
  revalidatePath("/taches", "layout");
  revalidatePath("/service", "layout");
  revalidatePath("/haccp");
  return { status: "success", message };
}

export async function completeTaskAction(_p: FormState, f: FormData): Promise<FormState> {
  return run("tasks.do", async (ctx) => {
    const file = f.get("photo");
    const photo = file instanceof File && file.size > 0 ? new Uint8Array(await file.arrayBuffer()) : null;
    await completeTask(ctx, { taskId: str(f, "taskId"), comment: str(f, "comment"), photo });
    return "Fait.";
  });
}
export async function cancelCompletionAction(_p: FormState, f: FormData): Promise<FormState> {
  return run("tasks.manage", async (ctx) => {
    await cancelCompletion(ctx, str(f, "id"), str(f, "reason"));
    return "Annulé (reste visible avec le motif).";
  });
}
export async function saveTaskAction(_p: FormState, f: FormData): Promise<FormState> {
  const id = str(f, "id") || null;
  return run("tasks.manage", async (ctx) => {
    await saveTask(ctx, id, {
      establishmentId: str(f, "establishmentId"),
      title: str(f, "title"),
      instructions: str(f, "instructions"),
      category: str(f, "category") as "autre",
      frequency: str(f, "frequency") as "daily",
      weekdays: f.getAll("weekday").map(Number),
      monthDay: str(f, "monthDay") || null,
      onceDate: str(f, "onceDate"),
      dueTime: str(f, "dueTime"),
      ...whoFor(str(f, "assigneeUserId")),
      photoRequired: f.get("photoRequired") === "on",
    } as never);
    return id ? "Tâche modifiée." : "Tâche ajoutée.";
  });
}
export async function archiveTaskAction(_p: FormState, f: FormData): Promise<FormState> {
  return run("tasks.manage", async (ctx) => {
    const a = str(f, "archived") === "1";
    await setTaskArchived(ctx, str(f, "id"), a);
    return a ? "Tâche archivée." : "Tâche réactivée.";
  });
}
