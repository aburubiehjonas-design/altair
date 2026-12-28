"use server";
import { pluriel } from "@/lib/format/pluriel";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  CashpadError,
  disconnectCashpad,
  rereadClosure,
  saveCashpadAccess,
  syncCashpad,
  testCashpad,
} from "@/lib/services/finance/cashpad";
import { cashpadSummary } from "@/lib/cashpad/summary";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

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
const tested = (r: {
  ok: boolean;
  error: string | null;
  closures: number;
  sample: string | null;
  anciennes?: number;
}): FormState =>
  !r.ok
    ? { status: "error", message: `Accès enregistré, mais Cashpad ne répond pas : ${r.error}` }
    : {
        status: "success",
        message: `Cashpad répond (${pluriel(r.closures, "clôture trouvée")}).${
          r.sample ? ` ${r.sample} : vérifiez que ce chiffre est le même dans votre Cashpad.` : ""
        }${
          r.anciennes
            ? ` ${pluriel(r.anciennes, "clôture lue", "clôtures lues")} avec les accès précédents ${r.anciennes > 1 ? "restent" : "reste"} dans vos ventes : si ce n'était pas la bonne caisse, annulez-${r.anciennes > 1 ? "les" : "la"} sur la page « Import des ventes ».`
            : ""
        }`,
      };

export async function saveCashpadAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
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
  f = asForm(f);
  const s = await requirePage("connect.manage");
  try {
    const r = await testCashpad(s.ctx, str(f, "establishmentId"));
    refresh();
    return tested(r);
  } catch (e) {
    return fail(e);
  }
}

export async function syncCashpadAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("sales.import");
  try {
    const r = await syncCashpad(s.ctx, str(f, "establishmentId"));
    refresh();
    return cashpadSummary(r);
  } catch (e) {
    return fail(e);
  }
}

export async function rereadClosureAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("sales.import");
  try {
    const n = str(f, "sequentialId");
    if (!/^\d{1,15}$/.test(n)) return { status: "error", message: "Clôture inconnue : rechargez la page." };
    const r = await rereadClosure(s.ctx, str(f, "establishmentId"), Number(n));
    refresh();
    if (r.error) return { status: "error", message: r.error };
    if (r.refused)
      return {
        status: "error",
        message: `${pluriel(r.refused, "ticket toujours refusé", "tickets toujours refusés")} : la raison est écrite sur la ligne.`,
      };
    return {
      status: "success",
      message: r.tickets
        ? `Clôture relue : ${pluriel(r.tickets, "ticket ajouté", "tickets ajoutés")} aux ventes.`
        : "Clôture relue : rien à ajouter.",
    };
  } catch (e) {
    return fail(e);
  }
}

export async function disconnectCashpadAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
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
