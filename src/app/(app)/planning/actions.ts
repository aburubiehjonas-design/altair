"use server";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { PlanningError, createShift, deleteShift, duplicateWeek, removeAbsence, setAbsence, setWeekBudget, setWeekPublished, unvalidateShift, updateShift, validateDay, validateShift } from "@/lib/services/planning";
import { addDays, mondayOf } from "@/lib/team/planning";

export type ActionState = { status: "idle" | "success" | "error"; message: string | null; fieldErrors: Record<string, string> };

function toError(e: unknown): ActionState {
  if (e instanceof ZodError) {
    const fieldErrors: Record<string, string> = {};
    for (const i of e.issues) fieldErrors[i.path.join(".") || "form"] ??= i.message;
    return { status: "error", message: [...new Set(Object.values(fieldErrors))].slice(0, 3).join(" · "), fieldErrors };
  }
  if (e instanceof PlanningError || e instanceof PermissionDeniedError) return { status: "error", message: e.message, fieldErrors: {} };
  console.error("[planning]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré.", fieldErrors: {} };
}
const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const back = (f: FormData, date: string) => `/planning?e=${encodeURIComponent(str(f, "establishmentId"))}&semaine=${mondayOf(date)}${str(f, "vue") === "jour" ? `&vue=jour&jour=${date}` : str(f, "vue") === "heures" ? "&vue=heures" : ""}`;

export async function saveShiftAction(_p: ActionState, f: FormData): Promise<ActionState> {
  const s = await requirePage("team.manage");
  const input = {
    establishmentId: str(f, "establishmentId"), employeeId: str(f, "employeeId") || null, team: str(f, "team") || null, date: str(f, "date"),
    startTime: str(f, "startTime"), endTime: str(f, "endTime"), breakMinutes: str(f, "breakMinutes"), tag: str(f, "tag"), note: str(f, "note"),
  };
  try {
    const id = str(f, "id");
    if (id) await updateShift(s.ctx, id, input); else await createShift(s.ctx, input);
  } catch (e) { return toError(e); }
  revalidatePath("/planning");
  redirect(back(f, input.date || new Date().toISOString().slice(0, 10)));
}

export async function deleteShiftAction(_p: ActionState, f: FormData): Promise<ActionState> {
  const s = await requirePage("team.manage");
  try { await deleteShift(s.ctx, str(f, "id")); } catch (e) { return toError(e); }
  revalidatePath("/planning");
  redirect(back(f, str(f, "date")));
}

export async function setAbsenceAction(_p: ActionState, f: FormData): Promise<ActionState> {
  const s = await requirePage("team.manage");
  try {
    await setAbsence(s.ctx, { employeeId: str(f, "employeeId"), date: str(f, "date"), until: str(f, "until") || null, kind: str(f, "kind"), part: str(f, "part"), note: str(f, "note") });
  } catch (e) { return toError(e); }
  revalidatePath("/planning");
  redirect(back(f, str(f, "date")));
}

export async function removeAbsenceAction(_p: ActionState, f: FormData): Promise<ActionState> {
  const s = await requirePage("team.manage");
  try { await removeAbsence(s.ctx, str(f, "id")); } catch (e) { return toError(e); }
  revalidatePath("/planning");
  redirect(back(f, str(f, "date")));
}

export async function duplicateWeekAction(_p: ActionState, f: FormData): Promise<ActionState> {
  const s = await requirePage("team.manage");
  const to = str(f, "week");
  try {
    const r = await duplicateWeek(s.ctx, str(f, "establishmentId"), addDays(to, -7), to);
    revalidatePath("/planning");
    return { status: "success", message: `${r.copied} shift(s) copié(s) depuis la semaine précédente${r.skipped ? `, ${r.skipped} ignoré(s) (absence, conflit ou salarié sans contrat)` : ""}.`, fieldErrors: {} };
  } catch (e) { return toError(e); }
}

export async function publishWeekAction(_p: ActionState, f: FormData): Promise<ActionState> {
  const s = await requirePage("team.manage");
  const publish = str(f, "publish") === "1";
  let emailed = 0;
  try { ({ emailed } = await setWeekPublished(s.ctx, str(f, "establishmentId"), str(f, "week"), publish)); } catch (e) { return toError(e); }
  if (emailed) deliverAfterResponse(s.ctx.organizationId);
  revalidatePath("/planning");
  return { status: "success", message: publish ? `Planning publié.${emailed ? ` ${emailed} salarié(s) prévenu(s) par e-mail.` : ""}` : "Planning repassé en brouillon.", fieldErrors: {} };
}

export async function validateShiftAction(_p: ActionState, f: FormData): Promise<ActionState> {
  const s = await requirePage("team.manage");
  try {
    await validateShift(s.ctx, str(f, "id"), { noShow: f.get("noShow") === "on", actualStart: str(f, "actualStart"), actualEnd: str(f, "actualEnd"), actualBreakMinutes: str(f, "actualBreakMinutes"), meals: str(f, "meals") });
  } catch (e) { return toError(e); }
  revalidatePath("/planning");
  redirect(back(f, str(f, "date")));
}

export async function unvalidateShiftAction(_p: ActionState, f: FormData): Promise<ActionState> {
  const s = await requirePage("team.manage");
  try { await unvalidateShift(s.ctx, str(f, "id")); } catch (e) { return toError(e); }
  revalidatePath("/planning");
  return { status: "success", message: "Validation annulée.", fieldErrors: {} };
}

export async function validateDayAction(_p: ActionState, f: FormData): Promise<ActionState> {
  const s = await requirePage("team.manage");
  try {
    const n = await validateDay(s.ctx, str(f, "establishmentId"), str(f, "date"), { mealsPerShift: Number(str(f, "meals") || 0) });
    revalidatePath("/planning");
    return { status: "success", message: `${n} shift(s) validé(s) tels que prévus.`, fieldErrors: {} };
  } catch (e) { return toError(e); }
}

export async function setBudgetAction(_p: ActionState, f: FormData): Promise<ActionState> {
  const s = await requirePage("team.manage");
  try {
    await setWeekBudget(s.ctx, str(f, "establishmentId"), str(f, "week"), { salesForecastHt: str(f, "salesForecastHt"), hoursBudget: str(f, "hoursBudget") });
    revalidatePath("/planning");
    return { status: "success", message: "Budget de la semaine enregistré.", fieldErrors: {} };
  } catch (e) { return toError(e); }
}
