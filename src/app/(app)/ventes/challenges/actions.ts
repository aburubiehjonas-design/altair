"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { ChallengeError, createChallenge, deleteChallenge } from "@/lib/services/team/challenges";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");

function toError(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof ChallengeError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[challenges]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}

export async function createChallengeAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("team.manage");
  let id: string;
  try {
    const rewards = [1, 2, 3].map((rank) => ({ rank, label: str(f, `reward${rank}`) }));
    const r = await createChallenge(s.ctx, {
      establishmentId: str(f, "establishmentId"),
      name: str(f, "name"),
      preset: str(f, "preset"),
      metric: str(f, "metric"),
      keywords: str(f, "keywords"),
      categories: str(f, "categories"),
      fromDay: str(f, "fromDay"),
      toDay: str(f, "toDay"),
      rewards,
      targetValue: str(f, "targetValue"),
    });
    id = r.id;
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/ventes/challenges");
  redirect(`/ventes/challenges/${id}`);
}

export async function deleteChallengeAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("team.manage");
  try {
    await deleteChallenge(s.ctx, str(f, "id"));
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/ventes/challenges");
  redirect("/ventes/challenges");
}
