"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { FormState } from "@/components/ui/action-form";
import { AdsError, chooseMetaAdAccount, disconnectMetaAds, setAdBudget } from "@/lib/services/marketing/ads";
import { asForm } from "@/lib/web/action-args";

const fail = (e: unknown, what: string): FormState => {
  if (e instanceof AdsError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error(`[publicité] ${what}`, e);
  return { status: "error", message: "Erreur technique : rien n'a été changé. Réessayez dans un instant." };
};

/** Budget mensuel prévu (comparaison et alertes seulement : ALTAIR ne dépense rien). */
export async function setAdBudgetAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  const platform = f.get("platform") === "google" ? "google" : "meta";
  try {
    await setAdBudget(s.ctx, String(f.get("establishmentId") ?? ""), platform, String(f.get("amount") ?? ""));
  } catch (e) {
    return fail(e, "budget");
  }
  revalidatePath("/marketing-aujourdhui/publicite");
  return { status: "success", message: "Budget prévu enregistré." };
}

export async function chooseAdAccountAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("connect.manage");
  try {
    await chooseMetaAdAccount(s.ctx, String(f.get("establishmentId") ?? ""), String(f.get("accountId") ?? ""));
  } catch (e) {
    return fail(e, "compte");
  }
  revalidatePath("/marketing-aujourdhui/publicite");
  return { status: "success", message: "Compte choisi : les dépenses seront lues dans quelques minutes." };
}

export async function disconnectAdsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("connect.manage");
  try {
    await disconnectMetaAds(s.ctx, String(f.get("establishmentId") ?? ""));
  } catch (e) {
    return fail(e, "retrait");
  }
  revalidatePath("/marketing-aujourdhui/publicite");
  return {
    status: "success",
    message:
      "Accès retiré : ALTAIR ne lit plus vos dépenses Meta. Pour le retirer aussi chez Facebook : Paramètres › Intégrations professionnelles, puis ALTAIR.",
  };
}
