"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { MenuCardError } from "@/lib/services/menu-cards";
import { PosterError } from "@/lib/services/posters";
import {
  CanvaError, archiveCanvaDesign, createCanvaDesign, disconnectCanva, openCardInCanva, openPosterInCanva, pullCanvaDesign, reopenCanvaDesign,
} from "@/lib/services/canva";
import type { FormState } from "@/components/ui/action-form";

export type CanvaResult = { ok: true; url: string; message?: string } | { ok: false; message: string };
function fail(e: unknown): { ok: false; message: string } {
  if (e instanceof CanvaError || e instanceof MenuCardError || e instanceof PosterError || e instanceof PermissionDeniedError) return { ok: false, message: e.message };
  console.error("[canva]", e);
  return { ok: false, message: "Erreur technique avec Canva : réessayez dans un instant." };
}

/** Ouvrir la carte dans Canva (importée la première fois). */
export async function openCardInCanvaAction(menuCardId: string): Promise<CanvaResult> {
  const s = await requirePage("marketing.manage");
  try { return { ok: true, url: await openCardInCanva(s.ctx, menuCardId) }; } catch (e) { return fail(e); }
}

/** Ouvrir l'affiche dans Canva (importée la première fois). */
export async function openPosterInCanvaAction(posterId: string): Promise<CanvaResult> {
  const s = await requirePage("marketing.manage");
  try { return { ok: true, url: await openPosterInCanva(s.ctx, posterId) }; } catch (e) { return fail(e); }
}

/** Nouveau design vierge dans Canva. */
export async function createCanvaDesignAction(input: { establishmentId: string; kind: "carte" | "affiche"; format: string; title: string }): Promise<CanvaResult> {
  const s = await requirePage("marketing.manage");
  try {
    const url = await createCanvaDesign(s.ctx, input);
    revalidatePath(input.kind === "carte" ? "/ma-carte" : "/affichage");
    return { ok: true, url };
  } catch (e) { return fail(e); }
}

export async function reopenCanvaDesignAction(id: string): Promise<CanvaResult> {
  const s = await requirePage("marketing.manage");
  try { return { ok: true, url: await reopenCanvaDesign(s.ctx, id) }; } catch (e) { return fail(e); }
}

/** Rapporter le design depuis Canva (export puis enregistrement dans ALTAIR) : renvoie la page où aller. */
export async function pullCanvaDesignAction(id: string): Promise<CanvaResult> {
  const s = await requirePage("marketing.manage");
  try {
    const r = await pullCanvaDesign(s.ctx, id);
    revalidatePath("/ma-carte");
    revalidatePath("/affichage");
    return { ok: true, url: r.href, message: r.message };
  } catch (e) { return fail(e); }
}

export async function disconnectCanvaAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try { await disconnectCanva(s.ctx, String(f.get("establishmentId") ?? "")); } catch (e) { return { status: "error", message: fail(e).message }; }
  revalidatePath("/ma-carte");
  revalidatePath("/affichage");
  return { status: "success", message: "Compte Canva délié. Vos designs restent dans votre compte Canva." };
}

export async function archiveCanvaDesignAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  const back = String(f.get("back") ?? "") === "/ma-carte" ? "/ma-carte" : "/affichage";
  try { await archiveCanvaDesign(s.ctx, String(f.get("id") ?? "")); } catch (e) { return { status: "error", message: fail(e).message }; }
  revalidatePath(back);
  redirect(back);
}
