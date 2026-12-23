"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { setHourBank } from "@/lib/services/team/hour-bank";
import { asForm } from "@/lib/web/action-args";
import { DomainError } from "@/lib/errors";
import { isMissingResource } from "@/lib/actions/quiet";

/** Active ou désactive la bande d'heures du restaurant, puis revient sur la page. */
export async function toggleHourBankAction(f: FormData) {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const est = String(f.get("establishmentId") ?? "");
  try {
    await setHourBank(s.ctx, est, f.get("on") === "1");
  } catch (e) {
    // Établissement d'un autre restaurant ou identifiant abîmé (K-864) : refus, rien n'est modifié.
    if (!(e instanceof DomainError) && !isMissingResource(e)) throw e;
  }
  revalidatePath("/planning");
  redirect(`/planning/bande-heures?e=${encodeURIComponent(est)}`);
}
