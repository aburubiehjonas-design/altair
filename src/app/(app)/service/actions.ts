"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError, type Permission } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { cancelCashCount, cancelCashWithdrawal, recordCashCount, recordCashWithdrawal } from "@/lib/services/cash-counts";
import { cancelWaiterClosing, recordWaiterClosing } from "@/lib/services/waiter-closings";
import { markLogbookDone, postLogbookEntry } from "@/lib/services/logbook";
import { closeIncident, reportIncident } from "@/lib/services/incidents";
import { declareOutage, restoreOutage } from "@/lib/services/briefing";
import { CASH_DENOMINATIONS } from "@/lib/ops/service";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
async function photoOf(f: FormData, k = "photo") {
  const file = f.get(k);
  return file instanceof File && file.size > 0 ? new Uint8Array(await file.arrayBuffer()) : null;
}
async function run(perm: Permission, fn: (ctx: Awaited<ReturnType<typeof requirePage>>["ctx"]) => Promise<string>): Promise<FormState> {
  const s = await requirePage(perm);
  let message: string;
  try { message = await fn(s.ctx); } catch (e) {
    if (e instanceof ZodError) return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
    if (e instanceof HaccpError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[service]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
  }
  revalidatePath("/service", "layout");
  return { status: "success", message };
}

export async function postLogbookAction(_p: FormState, f: FormData): Promise<FormState> {
  return run("logbook.use", async (ctx) => {
    await postLogbookEntry(ctx, { establishmentId: str(f, "establishmentId"), body: str(f, "body"), category: (str(f, "category") || "info") as "info", team: str(f, "team"), important: f.get("important") === "on" }, await photoOf(f));
    return "Message ajouté au cahier de liaison.";
  });
}
export async function logbookDoneAction(_p: FormState, f: FormData): Promise<FormState> {
  return run("logbook.use", async (ctx) => { await markLogbookDone(ctx, str(f, "id"), str(f, "note")); return "Marqué comme traité."; });
}
export async function cashCountAction(_p: FormState, f: FormData): Promise<FormState> {
  return run("cash.count", async (ctx) => {
    const counts: Record<string, number> = {};
    for (const d of CASH_DENOMINATIONS) { const v = str(f, `n:${d.code}`).trim(); if (v) counts[d.code] = /^\d+$/.test(v) ? Number(v) : -1; }
    if (Object.values(counts).some((n) => n < 0)) throw new HaccpError("Saisissez des nombres entiers de billets et de pièces.");
    const r = await recordCashCount(ctx, { establishmentId: str(f, "establishmentId"), kind: (str(f, "kind") || "fermeture") as "fermeture", counts, comment: str(f, "comment") }, await photoOf(f));
    return `Comptage enregistré : ${r.countedTotal.replace(".", ",")} €.`;
  });
}
export async function cancelCashCountAction(_p: FormState, f: FormData): Promise<FormState> {
  return run("cash.count", async (ctx) => { await cancelCashCount(ctx, str(f, "id"), str(f, "reason")); return "Comptage annulé (il reste visible avec le motif)."; });
}
export async function cashWithdrawalAction(_p: FormState, f: FormData): Promise<FormState> {
  return run("cash.count", async (ctx) => {
    const r = await recordCashWithdrawal(ctx, { establishmentId: str(f, "establishmentId"), kind: str(f, "kind") as "autre", amount: str(f, "amount"), label: str(f, "label") }, await photoOf(f));
    return `Sortie notée : ${r.amount.replace(".", ",")} €. Elle sera déduite des espèces attendues à la fermeture.`;
  });
}
export async function cancelCashWithdrawalAction(_p: FormState, f: FormData): Promise<FormState> {
  return run("cash.count", async (ctx) => { await cancelCashWithdrawal(ctx, str(f, "id"), str(f, "reason")); return "Sortie annulée (elle reste visible avec le motif)."; });
}
export async function waiterClosingAction(_p: FormState, f: FormData): Promise<FormState> {
  return run("cash.count", async (ctx) => {
    const r = await recordWaiterClosing(ctx, { establishmentId: str(f, "establishmentId"), waiter: str(f, "waiter"), groupe: str(f, "groupe"), cb: str(f, "cb"), especes: str(f, "especes"), autre: str(f, "autre") });
    return `Caisse de ${str(f, "waiter").trim()} notée : ${r.total.replace(".", ",")} €. Elle est ajoutée au total clôture caisse.`;
  });
}
export async function cancelWaiterClosingAction(_p: FormState, f: FormData): Promise<FormState> {
  return run("cash.count", async (ctx) => { await cancelWaiterClosing(ctx, str(f, "id"), str(f, "reason")); return "Saisie annulée (elle reste dans l'historique avec le motif)."; });
}
export async function reportIncidentAction(_p: FormState, f: FormData): Promise<FormState> {
  return run("maintenance.report", async (ctx) => {
    const r = await reportIncident(ctx, { establishmentId: str(f, "establishmentId"), kind: str(f, "kind") as "autre", severity: str(f, "severity") as "mineur", title: str(f, "title"),
      description: str(f, "description"), actionsTaken: str(f, "actionsTaken"), occurredTime: str(f, "occurredTime"),
      victim: str(f, "victim"), witnesses: str(f, "witnesses"), injury: str(f, "injury"), care: str(f, "care"), stoppage: (str(f, "stoppage") || null) as "inconnu" | null }, await photoOf(f));
    return r.notified ? `Incident enregistré : ${r.notified} responsable(s) ou RH prévenu(s) tout de suite.` : "Incident enregistré : la direction le voit dans le registre et dans le rapport de fermeture.";
  });
}
export async function closeIncidentAction(_p: FormState, f: FormData): Promise<FormState> {
  return run("maintenance.manage", async (ctx) => { await closeIncident(ctx, str(f, "id"), str(f, "followUp")); return "Incident clos."; });
}

export async function declareOutageAction(_p: FormState, f: FormData): Promise<FormState> {
  return run("logbook.use", async (ctx) => {
    const r = await declareOutage(ctx, { establishmentId: str(f, "establishmentId"), label: str(f, "label"), note: str(f, "note") });
    return r.notified ? `Plat signalé épuisé : ${r.notified} personne(s) prévenue(s).` : "Plat signalé épuisé (personne d'autre au planning à prévenir).";
  });
}
export async function restoreOutageAction(_p: FormState, f: FormData): Promise<FormState> {
  return run("logbook.use", async (ctx) => {
    const r = await restoreOutage(ctx, str(f, "id"));
    return r.notified ? `Plat de nouveau disponible : ${r.notified} personne(s) prévenue(s).` : "Plat de nouveau disponible (personne d'autre au planning à prévenir).";
  });
}
