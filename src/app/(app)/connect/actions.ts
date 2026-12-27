"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { ConnectError, disconnectConnector, setAutoSync, syncNow } from "@/lib/services/account/connect";
import { PennylaneError } from "@/lib/pennylane/client";
import { intervalText } from "@/lib/integrations/health";
import { PENNYLANE_KINDS } from "@/lib/pennylane/client";
import type { FormState } from "@/components/ui/action-form";
import { CASHPAD_PROVIDER, CashpadError, syncCashpad } from "@/lib/services/finance/cashpad";
import { cashpadSummary } from "@/lib/cashpad/summary";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const PROVIDER_RE = /^[a-z_]{2,40}$/;
function fail(e: unknown): FormState {
  if (
    e instanceof ConnectError ||
    e instanceof PennylaneError ||
    e instanceof CashpadError ||
    e instanceof PermissionDeniedError
  )
    return { status: "error", message: e.message };
  console.error("[connect]", e);
  return { status: "error", message: "Erreur technique : réessayez dans un instant." };
}
const refresh = (provider: string) => {
  revalidatePath("/connect");
  revalidatePath(`/connect/${provider}`);
  revalidatePath("/banque", "layout");
};

export async function syncNowAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("bank.manage");
  const provider = str(f, "provider");
  if (!PROVIDER_RE.test(provider)) return { status: "error", message: "Service non reconnu : rechargez la page." };
  try {
    if (provider === CASHPAD_PROVIDER) {
      const c = await syncCashpad(s.ctx, str(f, "establishmentId"));
      refresh(provider);
      return cashpadSummary(c);
    }
    const r = await syncNow(s.ctx, provider, str(f, "establishmentId"));
    refresh(provider);
    const parts = PENNYLANE_KINDS.map((k) => {
      const x = r[k.kind];
      return x ? (x.error ? `${k.label} : ${x.error}` : `${k.label} : ${x.count}`) : null;
    }).filter(Boolean);
    const anyOk = Object.values(r).some((x) => x && !x.error);
    return { status: anyOk ? "success" : "error", message: `Lecture terminée. ${parts.join(" · ")}` };
  } catch (e) {
    return fail(e);
  }
}

export async function autoSyncAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("connect.manage");
  const provider = str(f, "provider");
  if (!PROVIDER_RE.test(provider)) return { status: "error", message: "Service non reconnu : rechargez la page." };
  const enabled = str(f, "enabled") === "1";
  const raw = str(f, "intervalHours");
  const intervalHours = /^\d{1,3}$/.test(raw) ? Number(raw) : NaN;
  try {
    await setAutoSync(s.ctx, provider, str(f, "establishmentId"), { enabled, intervalHours });
    refresh(provider);
    return {
      status: "success",
      message: enabled
        ? `Lecture automatique activée (${intervalText(intervalHours)}).`
        : "Lecture automatique désactivée.",
    };
  } catch (e) {
    return fail(e);
  }
}

export async function disconnectConnectorAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("connect.manage");
  const provider = str(f, "provider");
  if (!PROVIDER_RE.test(provider)) return { status: "error", message: "Service non reconnu : rechargez la page." };
  const establishmentId = str(f, "establishmentId") || null;
  let r: { recordsDeleted: number; historyDeleted: number };
  try {
    r = await disconnectConnector(s.ctx, provider, establishmentId);
  } catch (e) {
    return fail(e);
  }
  refresh(provider);
  redirect(`/connect/${provider}?deconnecte=1&efface=${r.recordsDeleted}&historique=${r.historyDeleted}`);
}
