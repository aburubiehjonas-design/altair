"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  HaccpError, cancelReading, cancelReceptionControl, createReceptionControl, recordTemperatures, saveEquipment, setEquipmentArchived, type EquipmentInput, type ReceptionInput,
} from "@/lib/services/haccp";
import type { FormState } from "@/components/ui/action-form";

function toError(e: unknown): FormState {
  if (e instanceof ZodError) return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof HaccpError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[haccp]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
const str = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function recordTemperaturesAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("haccp.record");
  const ids = f.getAll("equipmentId").map(String);
  const entries = ids.map((id) => ({ equipmentId: id, temperature: str(f, `t:${id}`), correctiveAction: str(f, `a:${id}`), comment: str(f, `c:${id}`) }));
  let r: { count: number; nonConform: number };
  try { r = await recordTemperatures(s.ctx, { establishmentId: str(f, "establishmentId"), entries }); } catch (e) { return toError(e); }
  revalidatePath("/haccp", "layout");
  return { status: "success", message: `${r.count} relevé(s) enregistré(s)${r.nonConform ? `, dont ${r.nonConform} hors plage avec action corrective` : ", tous conformes"}.` };
}

export async function cancelReadingAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("haccp.manage");
  try { await cancelReading(s.ctx, str(f, "id"), str(f, "reason")); } catch (e) { return toError(e); }
  revalidatePath("/haccp", "layout");
  return { status: "success", message: "Relevé annulé (il reste visible, barré, avec le motif)." };
}

export async function saveEquipmentAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("haccp.manage");
  const id = str(f, "id") || null;
  const input: EquipmentInput = {
    establishmentId: str(f, "establishmentId"), name: str(f, "name"), kind: str(f, "kind") as EquipmentInput["kind"], location: str(f, "location"),
    tempTracked: f.get("tempTracked") === "on", tempMin: str(f, "tempMin"), tempMax: str(f, "tempMax"), readingsPerDay: str(f, "readingsPerDay") || "2",
  };
  try { await saveEquipment(s.ctx, id, input); } catch (e) { return toError(e); }
  revalidatePath("/haccp", "layout");
  if (id) redirect(`/haccp/equipements?e=${input.establishmentId}`);
  return { status: "success", message: `« ${input.name.trim()} » ajouté.` };
}

export async function archiveEquipmentAction(f: FormData): Promise<void> {
  const s = await requirePage("haccp.manage");
  await setEquipmentArchived(s.ctx, str(f, "id"), f.get("archived") === "1");
  revalidatePath("/haccp", "layout");
}

export async function createReceptionAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("haccp.record");
  let payload: ReceptionInput;
  try { payload = JSON.parse(str(f, "payload")) as ReceptionInput; } catch { return { status: "error", message: "Formulaire illisible : rechargez la page." }; }
  let id: string;
  try { id = (await createReceptionControl(s.ctx, payload)).id; } catch (e) { return toError(e); }
  revalidatePath("/haccp", "layout");
  redirect(`/haccp/receptions/${id}?ok=1`);
}

export async function cancelReceptionAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("haccp.manage");
  try { await cancelReceptionControl(s.ctx, str(f, "id"), str(f, "reason")); } catch (e) { return toError(e); }
  revalidatePath("/haccp", "layout");
  return { status: "success", message: "Contrôle annulé (il reste visible avec le motif)." };
}
