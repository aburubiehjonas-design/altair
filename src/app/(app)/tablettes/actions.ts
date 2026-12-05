"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import QRCode from "qrcode";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { TabletError, canManageAnyTablet, createTablet, updateTablet, formatPairingCode, renewPairingCode, revokeTablet, setTabletPhoto, setTabletSignature, PAIRING_MINUTES } from "@/lib/services/tablets";
import type { FormState } from "@/components/ui/action-form";

/** Garde des actions : il faut pouvoir gérer au moins un type de tablette ; le service vérifie le reste. */
async function manager() {
  const s = await requirePage();
  if (!canManageAnyTablet(s.ctx)) redirect("/acces-refuse?permission=clock.manage");
  return s;
}
const str = (f: FormData, k: string) => String(f.get(k) ?? "");
export type PairingState = { status: "idle" | "success" | "error"; message: string | null; code?: string; url?: string; qrSvg?: string };

function errorMessage(e: unknown, tag: string) {
  if (e instanceof ZodError) return [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ");
  if (e instanceof TabletError || e instanceof PermissionDeniedError) return e.message;
  console.error(`[tablettes:${tag}]`, e);
  return "Erreur technique : rien n'a été enregistré.";
}

async function pairingState(code: string): Promise<PairingState> {
  const h = await headers();
  const origin = process.env.APP_URL?.replace(/\/$/, "") ?? `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
  const url = `${origin}/tablette?code=${formatPairingCode(code)}`;
  return { status: "success", message: `Code valable ${PAIRING_MINUTES} minutes, une seule fois.`, code: formatPairingCode(code), url, qrSvg: await QRCode.toString(url, { type: "svg", margin: 1 }) };
}

export async function createTabletAction(_p: PairingState, f: FormData): Promise<PairingState> {
  const s = await manager();
  try {
    const r = await createTablet(s.ctx, { establishmentId: str(f, "establishmentId"), mode: str(f, "mode") as "pointeuse", name: str(f, "name"), service: str(f, "service"),
      modules: f.getAll("modules").map(String), photoOnPunch: str(f, "photo") === "1", signatureOnPunch: str(f, "signature") === "1" });
    revalidatePath("/tablettes");
    return pairingState(r.code);
  } catch (e) { return { status: "error", message: errorMessage(e, "creation") }; }
}

export async function renewTabletAction(_p: PairingState, f: FormData): Promise<PairingState> {
  const s = await manager();
  try {
    const r = await renewPairingCode(s.ctx, str(f, "id"));
    revalidatePath("/tablettes");
    return pairingState(r.code);
  } catch (e) { return { status: "error", message: errorMessage(e, "code") }; }
}

export async function revokeTabletAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await manager();
  try { await revokeTablet(s.ctx, str(f, "id")); } catch (e) { return { status: "error", message: errorMessage(e, "retrait") }; }
  revalidatePath("/tablettes");
  return { status: "success", message: "Tablette retirée : elle n'a plus accès à ALTAIR." };
}

export async function tabletPhotoAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await manager();
  const on = str(f, "on") === "1";
  try { await setTabletPhoto(s.ctx, str(f, "id"), on); } catch (e) { return { status: "error", message: errorMessage(e, "photo") }; }
  revalidatePath("/tablettes");
  return { status: "success", message: on ? "Photo au pointage activée." : "Photo au pointage désactivée." };
}

export async function tabletSignatureAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await manager();
  const on = str(f, "on") === "1";
  try { await setTabletSignature(s.ctx, str(f, "id"), on); } catch (e) { return { status: "error", message: errorMessage(e, "signature") }; }
  revalidatePath("/tablettes");
  return { status: "success", message: on ? "Signature au pointage activée." : "Signature au pointage désactivée." };
}

export async function updateTabletAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await manager();
  try {
    await updateTablet(s.ctx, str(f, "id"), { name: str(f, "name"), service: str(f, "service"), modules: f.getAll("modules").map(String) });
  } catch (e) { return { status: "error", message: errorMessage(e, "modification") }; }
  revalidatePath("/tablettes");
  return { status: "success", message: "Tablette modifiée : elle affiche ses nouveaux modules dès son prochain écran." };
}
