"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { ConnectError, disconnectConnector, setAutoSync, syncNow } from "@/lib/services/connect";
import { PennylaneError } from "@/lib/services/pennylane";
import { PENNYLANE_KINDS } from "@/lib/pennylane/client";
import type { FormState } from "@/components/ui/action-form";
import { IntegrationError, disconnectApp, testIntegration } from "@/lib/services/integrations-hub";
import { SocialError } from "@/lib/services/social";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const PROVIDER_RE = /^[a-z_]{2,40}$/;
function fail(e: unknown): FormState {
  if (e instanceof ConnectError || e instanceof PennylaneError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[connect]", e);
  return { status: "error", message: "Erreur technique : réessayez dans un instant." };
}
const refresh = (provider: string) => { revalidatePath("/connect"); revalidatePath(`/connect/${provider}`); revalidatePath("/banque", "layout"); };

export async function syncNowAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("bank.manage");
  const provider = str(f, "provider");
  if (!PROVIDER_RE.test(provider)) return { status: "error", message: "Service inconnu." };
  try {
    const r = await syncNow(s.ctx, provider, str(f, "establishmentId"));
    refresh(provider);
    const parts = PENNYLANE_KINDS.map((k) => { const x = r[k.kind]; return x ? (x.error ? `${k.label} : ${x.error}` : `${k.label} : ${x.count}`) : null; }).filter(Boolean);
    const anyOk = Object.values(r).some((x) => x && !x.error);
    return { status: anyOk ? "success" : "error", message: `Synchronisation terminée. ${parts.join(" · ")}` };
  } catch (e) { return fail(e); }
}

export async function autoSyncAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("connect.manage");
  const provider = str(f, "provider");
  if (!PROVIDER_RE.test(provider)) return { status: "error", message: "Service inconnu." };
  const enabled = str(f, "enabled") === "1";
  const raw = str(f, "intervalHours");
  const intervalHours = /^\d{1,3}$/.test(raw) ? Number(raw) : NaN;
  try {
    await setAutoSync(s.ctx, provider, str(f, "establishmentId"), { enabled, intervalHours });
    refresh(provider);
    return { status: "success", message: enabled ? `Synchronisation automatique activée (toutes les ${intervalHours} h).` : "Synchronisation automatique désactivée." };
  } catch (e) { return fail(e); }
}

export async function disconnectConnectorAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("connect.manage");
  const provider = str(f, "provider");
  if (!PROVIDER_RE.test(provider)) return { status: "error", message: "Service inconnu." };
  const establishmentId = str(f, "establishmentId") || null;
  let r: { recordsDeleted: number; historyDeleted: number };
  try { r = await disconnectConnector(s.ctx, provider, establishmentId); } catch (e) { return fail(e); }
  refresh(provider);
  redirect(`/connect/${provider}?deconnecte=1&efface=${r.recordsDeleted}&historique=${r.historyDeleted}`);
}

/** Test réel d'une connexion depuis sa carte (Intégrations). */
export async function testIntegrationAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("connect.manage");
  const provider = str(f, "provider");
  if (!PROVIDER_RE.test(provider)) return { status: "error", message: "Service inconnu." };
  try {
    const r = await testIntegration(s.ctx, provider, str(f, "establishmentId") || null);
    refresh(provider);
    return { status: r.ok ? "success" : "error", message: r.message };
  } catch (e) {
    if (e instanceof IntegrationError) return { status: "error", message: e.message };
    return fail(e);
  }
}

/** Déconnexion depuis la carte : accès effacé, rien n'est supprimé chez l'éditeur. */
export async function disconnectAppAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("connect.manage");
  const provider = str(f, "provider");
  if (!PROVIDER_RE.test(provider)) return { status: "error", message: "Service inconnu." };
  try {
    const r = await disconnectApp(s.ctx, provider, str(f, "establishmentId") || null);
    refresh(provider);
    return { status: "success", message: `Déconnecté. Accès effacé${r.recordsDeleted ? `, ${r.recordsDeleted} donnée(s) lue(s) effacée(s)` : ""}. Rien n'a été supprimé chez l'éditeur.` };
  } catch (e) {
    if (e instanceof IntegrationError) return { status: "error", message: e.message };
    if (e instanceof SocialError) return { status: "error", message: e.message };
    return fail(e);
  }
}
