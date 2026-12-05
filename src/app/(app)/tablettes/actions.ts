"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requireAnyPage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { TabletError, createTablet, renewPairingCode, revokeTablet, setTabletPhoto, setTabletSignature } from "@/lib/services/tablets";
import { pairingState, type PairingState } from "./pairing";
import type { FormState } from "@/components/ui/action-form";

const PERMS = ["clock.manage", "haccp.manage"] as const;
const str = (f: FormData, k: string) => String(f.get(k) ?? "");

function errorMessage(e: unknown, tag: string) {
  if (e instanceof ZodError) return [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ");
  if (e instanceof TabletError || e instanceof PermissionDeniedError) return e.message;
  console.error(`[tablettes:${tag}]`, e);
  return "Erreur technique : rien n'a été enregistré.";
}

export async function createTabletAction(_p: PairingState, f: FormData): Promise<PairingState> {
  const s = await requireAnyPage(PERMS);
  try {
    const r = await createTablet(s.ctx, { establishmentId: str(f, "establishmentId"), mode: str(f, "mode") as "pointeuse", name: str(f, "name"), photoOnPunch: str(f, "photo") === "1", signatureOnPunch: str(f, "signature") === "1" });
    revalidatePath("/tablettes"); revalidatePath("/haccp/appareils");
    return pairingState(r.code);
  } catch (e) { return { status: "error", message: errorMessage(e, "creation") }; }
}

export async function renewTabletAction(_p: PairingState, f: FormData): Promise<PairingState> {
  const s = await requireAnyPage(PERMS);
  try {
    const r = await renewPairingCode(s.ctx, str(f, "id"));
    revalidatePath("/tablettes"); revalidatePath("/haccp/appareils");
    return pairingState(r.code);
  } catch (e) { return { status: "error", message: errorMessage(e, "code") }; }
}

export async function revokeTabletAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requireAnyPage(PERMS);
  try { await revokeTablet(s.ctx, str(f, "id")); } catch (e) { return { status: "error", message: errorMessage(e, "retrait") }; }
  revalidatePath("/tablettes"); revalidatePath("/haccp/appareils");
  return { status: "success", message: "Tablette retirée : elle n'a plus accès à ALTAIR." };
}

export async function tabletPhotoAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requireAnyPage(PERMS);
  const on = str(f, "on") === "1";
  try { await setTabletPhoto(s.ctx, str(f, "id"), on); } catch (e) { return { status: "error", message: errorMessage(e, "photo") }; }
  revalidatePath("/tablettes"); revalidatePath("/haccp/appareils");
  return { status: "success", message: on ? "Photo au pointage activée." : "Photo au pointage désactivée." };
}

export async function tabletSignatureAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requireAnyPage(PERMS);
  const on = str(f, "on") === "1";
  try { await setTabletSignature(s.ctx, str(f, "id"), on); } catch (e) { return { status: "error", message: errorMessage(e, "signature") }; }
  revalidatePath("/tablettes"); revalidatePath("/haccp/appareils");
  return { status: "success", message: on ? "Signature au pointage activée." : "Signature au pointage désactivée." };
}
