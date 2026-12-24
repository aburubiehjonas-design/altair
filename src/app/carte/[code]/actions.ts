"use server";
import { revalidatePath } from "next/cache";
import { currentSession } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { LoyaltyError } from "@/lib/services/marketing/loyalty";
import { redeemCard, stampCard } from "@/lib/services/marketing/loyalty-cards";
import { todayParis } from "@/lib/web/scope";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

async function run(f: FormData, fn: typeof stampCard | typeof redeemCard, ok: string): Promise<FormState> {
  const s = await currentSession();
  if (!s?.ctx) return { status: "error", message: "Connectez-vous à ALTAIR pour tamponner." };
  const code = String(f.get("code") ?? "");
  try {
    await fn(s.ctx, code, todayParis());
  } catch (e) {
    if (e instanceof LoyaltyError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[carte]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
  revalidatePath(`/carte/${code}`);
  return { status: "success", message: ok };
}

export async function stampAction(_p: FormState, f: FormData) {
  f = asForm(f);
  return run(f, stampCard, "Tampon ajouté.");
}
export async function redeemAction(_p: FormState, f: FormData) {
  f = asForm(f);
  return run(f, redeemCard, "Récompense remise.");
}
