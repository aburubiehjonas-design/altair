"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { TabletError, createTablet, renewPairingCode, revokeTablet } from "@/lib/services/tablets";
import type { FormState } from "@/components/ui/action-form";
import { pairingState, type PairingState } from "../../tablettes/pairing";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const PATH = "/haccp/appareils";

function errorMessage(e: unknown, tag: string) {
  if (e instanceof ZodError) return [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ");
  if (e instanceof TabletError || e instanceof PermissionDeniedError) return e.message;
  console.error(`[haccp:appareils:${tag}]`, e);
  return "Erreur technique : rien n'a été enregistré.";
}

export async function addDeviceAction(_p: PairingState, f: FormData): Promise<PairingState> {
  const s = await requirePage("haccp.manage");
  try {
    const r = await createTablet(s.ctx, { establishmentId: str(f, "establishmentId"), mode: "haccp", name: str(f, "name") });
    revalidatePath(PATH);
    return pairingState(r.code);
  } catch (e) { return { status: "error", message: errorMessage(e, "ajout") }; }
}

export async function renewDeviceAction(_p: PairingState, f: FormData): Promise<PairingState> {
  const s = await requirePage("haccp.manage");
  try {
    const r = await renewPairingCode(s.ctx, str(f, "id"));
    revalidatePath(PATH);
    return pairingState(r.code);
  } catch (e) { return { status: "error", message: errorMessage(e, "renouvellement") }; }
}

export async function revokeDeviceAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("haccp.manage");
  try { await revokeTablet(s.ctx, str(f, "id")); } catch (e) { return { status: "error", message: errorMessage(e, "retrait") }; }
  revalidatePath(PATH);
  return { status: "success", message: "Appareil retiré." };
}
