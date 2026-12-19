"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  CashpadError,
  confirmCashpadUnit,
  disconnectCashpad,
  saveCashpadAccess,
  syncCashpad,
  testCashpad,
} from "@/lib/services/finance/cashpad";
import { cashpadSummary } from "@/lib/cashpad/summary";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof CashpadError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[cashpad]", e);
  return { status: "error", message: "Erreur technique : réessayez dans un instant." };
}
const refresh = () => {
  revalidatePath("/ventes", "layout");
  revalidatePath("/connect");
  revalidatePath("/administration/connexions");
};
const tested = (r: { ok: boolean; error: string | null; closures: number; needsUnit: boolean }): FormState =>
  !r.ok
    ? { status: "error", message: `Accès enregistré, mais Cashpad ne répond pas : ${r.error}` }
    : {
        status: "success",
        message: r.needsUnit
          ? `Cashpad répond (${r.closures} clôture(s) trouvée(s)). Dernière étape : confirmez le montant ci-dessous.`
          : `Cashpad répond (${r.closures} clôture(s) trouvée(s)).`,
      };

export async function saveCashpadAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("connect.manage");
  try {
    const r = await saveCashpadAccess(s.ctx, str(f, "establishmentId"), {
      baseUrl: str(f, "baseUrl"),
      installationId: str(f, "installationId"),
      email: str(f, "email"),
      token: str(f, "token"),
    });
    refresh();
    return tested(r);
  } catch (e) {
    return fail(e);
  }
}

export async function testCashpadAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("connect.manage");
  try {
    const r = await testCashpad(s.ctx, str(f, "establishmentId"));
    refresh();
    return tested(r);
  } catch (e) {
    return fail(e);
  }
}

export async function confirmUnitAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("connect.manage");
  const unit = str(f, "unit");
  if (unit !== "eur" && unit !== "cents") return { status: "error", message: "Choix inconnu." };
  try {
    await confirmCashpadUnit(s.ctx, str(f, "establishmentId"), unit);
    // Première lecture tout de suite : les ventes arrivent sans attendre le prochain passage.
    const r = await syncCashpad(s.ctx, str(f, "establishmentId"));
    refresh();
    return cashpadSummary(r);
  } catch (e) {
    return fail(e);
  }
}

export async function syncCashpadAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("sales.import");
  try {
    const r = await syncCashpad(s.ctx, str(f, "establishmentId"));
    refresh();
    return cashpadSummary(r);
  } catch (e) {
    return fail(e);
  }
}

export async function disconnectCashpadAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("connect.manage");
  try {
    await disconnectCashpad(s.ctx, str(f, "establishmentId"));
    refresh();
    return {
      status: "success",
      message:
        "Cashpad déconnecté : clé effacée. Les ventes déjà importées restent dans ALTAIR ; rien n'a été supprimé chez Cashpad.",
    };
  } catch (e) {
    return fail(e);
  }
}
