"use server";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  VisibilityError,
  checkListing,
  markWeeklyTask,
  publicRestaurantUrl,
  setPublicPage,
} from "@/lib/services/marketing/visibility";
import { todayParis } from "@/lib/web/scope";
import { publicOrigin } from "@/lib/http/public-origin";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError) return { status: "error", message: "Donnée invalide." };
  if (e instanceof VisibilityError || e instanceof PermissionDeniedError)
    return { status: "error", message: e.message };
  console.error("[partout]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
const done = (message: string): FormState => {
  revalidatePath("/referencement/partout");
  revalidatePath("/referencement");
  return { status: "success", message };
};

/** « Identique » (aucune case) ou les informations différentes cochées. */
export async function checkSiteAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  const mismatches = f.getAll("diff").map(String);
  try {
    await checkListing(
      s.ctx,
      { establishmentId: str(f, "establishmentId"), directory: str(f, "directory"), mismatches },
      todayParis(),
      publicOrigin(await headers()),
    );
  } catch (e) {
    return fail(e);
  }
  return done(mismatches.length ? "Noté : à corriger." : "Noté : identique.");
}

export async function publicPageAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  const enabled = str(f, "enabled") === "1";
  let slug: string | null = null;
  try {
    slug = (await setPublicPage(s.ctx, { establishmentId: str(f, "establishmentId"), enabled })).publicSlug;
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/restaurant/${slug}`);
  return enabled && slug
    ? { ...done("Page en ligne."), link: publicRestaurantUrl(slug), linkLabel: "Adresse de la page" }
    : done("Page retirée.");
}

export async function weeklyTaskAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try {
    await markWeeklyTask(
      s.ctx,
      { establishmentId: str(f, "establishmentId"), code: str(f, "code"), done: str(f, "done") === "1" },
      todayParis(),
    );
  } catch (e) {
    return fail(e);
  }
  return done("C'est noté.");
}
