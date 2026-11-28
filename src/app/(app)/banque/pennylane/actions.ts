"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { PennylaneError, disconnectPennylane, savePennylaneToken, syncPennylane, testPennylane, type KindSync } from "@/lib/services/pennylane";
import { PENNYLANE_KINDS } from "@/lib/pennylane/client";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof PennylaneError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[pennylane]", e);
  return { status: "error", message: "Erreur technique : réessayez dans un instant." };
}
function summary(r: Partial<Record<string, KindSync>>): FormState {
  const parts = PENNYLANE_KINDS.map((k) => { const x = r[k.kind]; return x ? (x.error ? `${k.label} : ${x.error}` : `${k.label} : ${x.count}`) : null; }).filter(Boolean);
  const anyOk = Object.values(r).some((x) => x && !x.error);
  return { status: anyOk ? "success" : "error", message: `Lecture terminée. ${parts.join(" · ")}` };
}
const refresh = () => { revalidatePath("/banque", "layout"); revalidatePath("/connect"); };

export async function saveTokenAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("connect.manage");
  try {
    const r = await savePennylaneToken(s.ctx, str(f, "establishmentId"), str(f, "token"));
    refresh();
    if (!r.ok) return { status: "error", message: `Jeton enregistré, mais Pennylane le refuse : ${r.error}` };
    return r.synced ? { ...summary(r.synced), message: `Connecté à ${r.companyName ?? "Pennylane"}. ${summary(r.synced).message}` } : { status: "success", message: "Connecté." };
  } catch (e) { return fail(e); }
}

export async function syncAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("bank.manage");
  try { const r = await syncPennylane(s.ctx, str(f, "establishmentId")); refresh(); return summary(r); } catch (e) { return fail(e); }
}

export async function testAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("connect.manage");
  try {
    const r = await testPennylane(s.ctx, str(f, "establishmentId"));
    refresh();
    return r.ok ? { status: "success", message: `Accès vérifié : ${r.companyName ?? "société Pennylane"}.` } : { status: "error", message: r.error ?? "Échec du test." };
  } catch (e) { return fail(e); }
}

export async function disconnectAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("connect.manage");
  try { await disconnectPennylane(s.ctx, str(f, "establishmentId"), str(f, "erase") === "1"); refresh(); return { status: "success", message: "Pennylane déconnecté, jeton effacé." }; } catch (e) { return fail(e); }
}
