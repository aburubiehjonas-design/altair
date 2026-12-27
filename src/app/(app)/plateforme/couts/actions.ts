"use server";
import { notFound } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requestMeta, requirePage } from "@/lib/auth/session";
import {
  addPlatformCost,
  changePlatformCostPrice,
  deletePlatformCost,
  stopPlatformCost,
} from "@/lib/services/platform/platform-costs";
import { PlatformAccessError, PlatformActionError, isPlatformAdmin } from "@/lib/services/platform/platform";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

async function run(
  f: FormData,
  message: string,
  act: (userId: string, meta: { ip: string | null }) => Promise<unknown>,
) {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  try {
    const r = await act(s.user.id, { ip: (await requestMeta()).ip });
    // Un texte rendu par le service remplace le message habituel (rien n'a changé).
    if (typeof r === "string") message = r;
  } catch (e) {
    if (e instanceof PlatformAccessError) notFound();
    if (e instanceof PlatformActionError) return { status: "error", message: e.message } satisfies FormState;
    console.error("[plateforme, coûts]", e);
    return { status: "error", message: "Erreur technique : rien n'a été modifié." } satisfies FormState;
  }
  revalidatePath("/plateforme/couts");
  return { status: "success", message } satisfies FormState;
}
const str = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function addCostAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(f, "Coût ajouté.", (userId, meta) =>
    addPlatformCost(
      userId,
      {
        label: str(f, "label"),
        category: str(f, "category"),
        amount: str(f, "amount"),
        period: str(f, "period"),
        startedOn: str(f, "startedOn"),
      },
      meta,
    ),
  );
}

export async function changeCostPriceAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(f, "Nouveau prix enregistré : les mois passés gardent l'ancien.", async (userId, meta) => {
    const r = await changePlatformCostPrice(
      userId,
      str(f, "id"),
      { amount: str(f, "amount"), from: str(f, "from") },
      meta,
    );
    return r.changed ? undefined : "Aucun changement : ce prix était déjà enregistré.";
  });
}

export async function stopCostAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const message = str(f, "endedOn")
    ? "Date de fin enregistrée : les mois passés gardent leur montant."
    : "Coût remis en cours.";
  return run(f, message, async (userId, meta) => {
    const r = await stopPlatformCost(userId, str(f, "id"), str(f, "endedOn"), meta);
    return r.changed ? undefined : "Aucun changement : cette date était déjà enregistrée.";
  });
}

export async function deleteCostAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(f, "Ligne supprimée.", (userId, meta) => deletePlatformCost(userId, str(f, "id"), meta));
}
