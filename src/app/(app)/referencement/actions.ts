"use server";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { LINK_KEYS } from "@/lib/seo/rules";
import { SeoError, markListing, saveSeoProfile } from "@/lib/services/marketing/seo";
import { todayParis } from "@/lib/web/scope";
import type { FormState } from "@/components/ui/action-form";
import { publicOrigin } from "@/lib/http/public-origin";
import { GoogleError } from "@/lib/google/business";
import { readHoursForm } from "@/lib/google/fiche-edit";
import { saveGoogleFiche } from "@/lib/services/marketing/google-fiche-edit";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof SeoError || e instanceof PermissionDeniedError || e instanceof GoogleError)
    return { status: "error", message: e.message };
  console.error("[referencement]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
async function origin() {
  const h = await headers();
  return publicOrigin(h);
}

export async function saveSeoAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  const google = str(f, "google") === "1";
  let hours;
  try {
    // Fiche Google reliée : horaires lus avant tout enregistrement (une plage à moitié remplie n'enregistre rien).
    if (google) hours = readHoursForm((k) => str(f, k));
    await saveSeoProfile(s.ctx, {
      establishmentId: str(f, "establishmentId"),
      description: str(f, "description"),
      cuisines: str(f, "cuisines"),
      priceRange: str(f, "priceRange"),
      phone: str(f, "phone"),
      email: str(f, "email"),
      website: str(f, "website"),
      menuUrl: str(f, "menuUrl"),
      keywords: str(f, "keywords"),
      links: Object.fromEntries(LINK_KEYS.map((l) => [l.code, str(f, `link_${l.code}`)])),
    });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/referencement");
  if (!google) return { status: "success", message: "Fiche enregistrée : balisage et fiche texte mis à jour." };
  try {
    const r = await saveGoogleFiche(s.ctx, str(f, "establishmentId"), {
      description: str(f, "description"),
      phone: str(f, "phone"),
      website: str(f, "website"),
      hours,
    });
    revalidatePath("/reputation/fiche");
    return {
      status: "success",
      message: r.sent.length
        ? "Fiche enregistrée et envoyée à votre fiche Google. Google peut mettre quelques minutes à l'afficher, parfois après son propre contrôle."
        : "Fiche enregistrée. Rien n'avait changé par rapport à votre fiche Google.",
    };
  } catch (e) {
    const m = fail(e);
    return {
      status: "error",
      message: `Fiche enregistrée dans ALTAIR, mais pas sur Google : ${m.status === "error" ? m.message : "erreur"}`,
    };
  }
}

export async function markListingAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try {
    await markListing(
      s.ctx,
      {
        establishmentId: str(f, "establishmentId"),
        directory: str(f, "directory"),
        status: str(f, "status"),
        url: str(f, "url"),
      },
      todayParis(),
      await origin(),
    );
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/referencement");
  return {
    status: "success",
    message:
      str(f, "status") === "en_ligne"
        ? "Annuaire vérifié avec les informations actuelles."
        : "Annuaire noté comme absent.",
  };
}
