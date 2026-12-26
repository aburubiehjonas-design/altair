"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { SpaceError } from "@/lib/services/team/employee-commun";
import {
  PayslipBatchError,
  cancelPayslipBatch,
  createPayslipBatch,
  distributePayslipBatch,
} from "@/lib/services/team/payslip-batches";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { todayParis } from "@/lib/web/scope";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof PayslipBatchError || e instanceof SpaceError || e instanceof PermissionDeniedError)
    return { status: "error", message: e.message };
  console.error("[bulletins]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}

/** Dépôt du PDF groupé : lecture des pages puis écran de vérification. */
export async function uploadPayslipBatchAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.sensitive");
  const file = f.get("file");
  if (!(file instanceof File) || !file.size) return { status: "error", message: "Choisissez le PDF des bulletins." };
  let id: string;
  try {
    const b = await createPayslipBatch(s.ctx, {
      establishmentId: str(f, "establishmentId"),
      fileName: file.name,
      bytes: await octetsRecus(file),
      period: str(f, "period") || null,
      today: todayParis(),
    });
    id = b.id;
    // Un seul geste quand tout est reconnu avec certitude : distribué tout de suite, l'écran montre le résultat.
    if (b.certain) await distributePayslipBatch(s.ctx, id, { period: b.period, assignments: {} });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/rh/bulletins");
  revalidatePath("/mon-planning/documents");
  redirect(`/rh/bulletins/${id}`);
}

/** Distribution : un bulletin par salarié, d'après les choix de l'écran de vérification. */
export async function distributePayslipBatchAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.sensitive");
  const id = str(f, "batchId");
  const assignments: Record<string, string> = {};
  for (const [k, v] of f.entries()) {
    const m = /^page-(\d+)$/.exec(k);
    if (m) assignments[m[1]!] = String(v);
  }
  let r: Awaited<ReturnType<typeof distributePayslipBatch>>;
  try {
    r = await distributePayslipBatch(s.ctx, id, { period: str(f, "period"), assignments });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/rh/bulletins");
  revalidatePath(`/rh/bulletins/${id}`);
  revalidatePath("/mon-planning/documents");
  const skipped = r.skippedPages.length
    ? ` ${r.skippedPages.length} page${r.skippedPages.length > 1 ? "s" : ""} non distribuée${r.skippedPages.length > 1 ? "s" : ""} (${r.skippedPages.join(", ")}).`
    : "";
  return {
    status: "success",
    message: `${r.employees} bulletin${r.employees > 1 ? "s" : ""} rangé${r.employees > 1 ? "s" : ""} dans les dossiers et visible${r.employees > 1 ? "s" : ""} dans Mon planning.${skipped}`,
  };
}

export async function cancelPayslipBatchAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.sensitive");
  try {
    await cancelPayslipBatch(s.ctx, str(f, "batchId"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/rh/bulletins");
  redirect(`/rh/bulletins?e=${encodeURIComponent(str(f, "establishmentId"))}`);
}
