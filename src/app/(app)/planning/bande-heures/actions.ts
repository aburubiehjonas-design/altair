"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { setHourBank } from "@/lib/services/team/hour-bank";

/** Active ou désactive la bande d'heures du restaurant, puis revient sur la page. */
export async function toggleHourBankAction(f: FormData) {
  const s = await requirePage("team.manage");
  const est = String(f.get("establishmentId") ?? "");
  await setHourBank(s.ctx, est, f.get("on") === "1");
  revalidatePath("/planning");
  redirect(`/planning/bande-heures?e=${encodeURIComponent(est)}`);
}
