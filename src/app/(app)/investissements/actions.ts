"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  ScenarioError,
  createScenario,
  duplicateScenario,
  setScenarioStatus,
  updateScenario,
  type ScenarioFormInput,
} from "@/lib/services/finance/investments";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof ScenarioError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  if (e instanceof SyntaxError) return { status: "error", message: "Formulaire illisible : rechargez la page." };
  console.error("[investissements]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
const refresh = () => revalidatePath("/investissements", "layout");

export async function saveScenarioAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("investments.manage");
  const id = str(f, "id");
  let target: string;
  try {
    const input = JSON.parse(str(f, "payload")) as ScenarioFormInput;
    target = id ? (await updateScenario(s.ctx, id, input)).id : (await createScenario(s.ctx, input)).id;
  } catch (e) {
    return fail(e);
  }
  refresh();
  redirect(`/investissements/${target}`);
}

export async function duplicateScenarioAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("investments.manage");
  let id: string;
  try {
    id = (await duplicateScenario(s.ctx, str(f, "id"))).id;
  } catch (e) {
    return fail(e);
  }
  refresh();
  redirect(`/investissements/${id}/modifier`);
}

export async function scenarioStatusAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("investments.manage");
  try {
    await setScenarioStatus(s.ctx, str(f, "id"), str(f, "status"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: "Statut mis à jour." };
}
