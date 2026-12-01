"use server";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { LINK_KEYS } from "@/lib/seo/rules";
import { SeoError, markListing, saveSeoProfile } from "@/lib/services/seo";
import { todayParis } from "@/lib/web/scope";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError) return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof SeoError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[referencement]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
async function origin() {
  const h = await headers();
  return process.env.APP_URL?.replace(/\/$/, "") ?? `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
}

export async function saveSeoAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try {
    await saveSeoProfile(s.ctx, {
      establishmentId: str(f, "establishmentId"), description: str(f, "description"), cuisines: str(f, "cuisines"), priceRange: str(f, "priceRange"),
      phone: str(f, "phone"), email: str(f, "email"), website: str(f, "website"), menuUrl: str(f, "menuUrl"), keywords: str(f, "keywords"),
      links: Object.fromEntries(LINK_KEYS.map((l) => [l.code, str(f, `link_${l.code}`)])),
    });
  } catch (e) { return fail(e); }
  revalidatePath("/referencement");
  return { status: "success", message: "Fiche enregistrée : balisage et fiche texte mis à jour." };
}

export async function markListingAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try { await markListing(s.ctx, { establishmentId: str(f, "establishmentId"), directory: str(f, "directory"), status: str(f, "status"), url: str(f, "url") }, todayParis(), await origin()); } catch (e) { return fail(e); }
  revalidatePath("/referencement");
  return { status: "success", message: str(f, "status") === "en_ligne" ? "Annuaire vérifié avec les informations actuelles." : "Annuaire noté comme absent." };
}
