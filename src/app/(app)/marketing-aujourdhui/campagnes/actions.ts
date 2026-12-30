"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { FormState } from "@/components/ui/action-form";
import { CampaignError, createGroupCampaign } from "@/lib/services/marketing/group-campaigns";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { asForm } from "@/lib/web/action-args";

/** Campagne du groupe (v0.638) : une publication « à valider » par établissement coché. */
export async function createGroupCampaignAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    const ids = f.getAll("site").map(String);
    try {
      const r = await createGroupCampaign(s.ctx, {
        title: String(f.get("title") ?? ""),
        googleText: String(f.get("googleText") ?? ""),
        socialCaption: String(f.get("socialCaption") ?? ""),
        networks: f.getAll("network").map(String),
        mediaId: String(f.get("mediaIds") ?? "") || null,
        scheduledAt: String(f.get("scheduledAt") ?? ""),
        sites: ids.map((id) => ({ establishmentId: id, budget: String(f.get(`budget_${id}`) ?? "") })),
      });
      revalidatePath("/marketing-aujourdhui/campagnes");
      const base = `Campagne créée : ${r.created} établissement${r.created > 1 ? "s" : ""} ${r.created > 1 ? "doivent" : "doit"} la valider.${r.closed.length ? ` Ce jour-là, noté fermé : ${r.closed.join(", ")}.` : ""}`;
      return {
        status: r.notes.length ? "error" : "success",
        message: r.notes.length
          ? `${base} À corriger : ${r.notes.join(" · ")}. Renvoyez ensuite seulement ce qui manque, à ces établissements seulement.`
          : base,
      };
    } catch (e) {
      if (e instanceof CampaignError || e instanceof PermissionDeniedError)
        return { status: "error", message: e.message };
      console.error("[campagne groupe]", e);
      return { status: "error", message: "Erreur technique : rien n'a été créé. Réessayez dans un instant." };
    }
  });
}
