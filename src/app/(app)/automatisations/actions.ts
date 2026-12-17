"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  AutomationError,
  createRule,
  deleteRule,
  previewRule,
  setPaused,
  setRuleEnabled,
  updateRule,
  type RuleInput,
} from "@/lib/services/steering/automations";
import { todayParis } from "@/lib/web/scope";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof AutomationError || e instanceof PermissionDeniedError)
    return { status: "error", message: e.message };
  console.error("[automatisations]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
const refresh = () => revalidatePath("/automatisations");
const input = (f: FormData): RuleInput => ({
  name: str(f, "name"),
  trigger: str(f, "trigger"),
  minSeverity: str(f, "minSeverity") || "warning",
  establishmentId: str(f, "establishmentId"),
  recipientIds: f.getAll("recipientIds").map(String),
  byEmail: f.get("byEmail") === "on",
  action: str(f, "action") || "notify",
  params: { thresholdPct: str(f, "thresholdPct"), minAmountEur: str(f, "minAmountEur"), minutes: str(f, "minutes") },
  conditions: {
    weekdays: f.getAll("condWeekdays").map(String),
    hourFrom: str(f, "condHourFrom"),
    hourTo: str(f, "condHourTo"),
    keyword: str(f, "condKeyword"),
  },
  delayMinutes: str(f, "delayMinutes") || 0,
  approverId: str(f, "approverId"),
});

export async function saveRuleAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("automations.manage");
  const id = str(f, "id");
  try {
    if (id) await updateRule(s.ctx, id, input(f));
    else await createRule(s.ctx, input(f));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return {
    status: "success",
    message: id ? "Règle mise à jour." : "Règle créée : elle tourne toutes les 15 minutes, de 7 h à 22 h.",
  };
}

export async function toggleRuleAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("automations.manage");
  try {
    await setRuleEnabled(s.ctx, str(f, "id"), str(f, "on") === "1");
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: str(f, "on") === "1" ? "Règle réactivée." : "Règle mise en pause." };
}

export async function deleteRuleAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("automations.manage");
  try {
    await deleteRule(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: "Règle supprimée." };
}

export async function pauseAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("automations.manage");
  const on = str(f, "paused") === "1";
  try {
    await setPaused(s.ctx, on, str(f, "reason") || null);
  } catch (e) {
    return fail(e);
  }
  refresh();
  return {
    status: "success",
    message: on ? "Arrêt d'urgence actif : plus aucune automatisation ne tourne." : "Automatisations relancées.",
  };
}

export async function previewAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("automations.manage");
  try {
    const r = await previewRule(s.ctx, str(f, "id"), todayParis());
    const total = r.reduce((t, x) => t + x.items.length, 0);
    const notes = [...new Set(r.flatMap((x) => x.notes ?? []))].slice(0, 3);
    if (!total)
      return {
        status: "success",
        message: `Rien à signaler en ce moment pour cette règle.${notes.length ? ` ${notes.join(" ")}` : ""}`,
      };
    const lines = r
      .filter((x) => x.items.length)
      .map(
        (x) =>
          `${x.name} : ${x.items
            .slice(0, 3)
            .map((i) => i.title)
            .join(" ; ")}${x.items.length > 3 ? ` (+${x.items.length - 3})` : ""}`,
      );
    return { status: "success", message: `En ce moment, ${pluriel(total, "situation")} : ${lines.join(" · ")}` };
  } catch (e) {
    return fail(e);
  }
}
