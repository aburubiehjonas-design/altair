"use server";
import { revalidatePath } from "next/cache";
import { quietAction } from "@/lib/actions/quiet";
import { requirePage } from "@/lib/auth/session";
import { setPreference } from "@/lib/services/core/notification-preferences";
import { DIGEST_CATEGORY } from "@/lib/services/account/establishment-comparison";
import { asForm } from "@/lib/web/action-args";

/** Un bouton : recevoir ou non le résumé Achats du lundi par e-mail. */
export async function toggleDigestAction(f: FormData) {
  f = asForm(f);
  return quietAction("toggleDigestAction", async () => {
    const s = await requirePage("purchases.view");
    await setPreference(s.ctx, { category: DIGEST_CATEGORY, channel: "email", enabled: f.get("on") === "1" });
    revalidatePath("/achats/etablissements");
  });
}
