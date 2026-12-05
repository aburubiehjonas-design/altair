"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { createGateway, createSensor, excursionToMaintenance, rotateSensorToken, setGatewayArchived, setSensorArchived, simulateSensorReading, updateSensorSettings } from "@/lib/services/haccp-sensors";
import type { SensorVendor } from "@/lib/haccp/sensor-vendors";
import { closeCorrectiveAction, reportCorrectiveAction } from "@/lib/services/haccp-corrective";
import type { FormState } from "@/components/ui/action-form";

function toError(e: unknown): FormState {
  if (e instanceof ZodError) return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof HaccpError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[haccp auto]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const TOKEN_LABEL = "Jeton de la sonde, montré une seule fois : à coller dans la passerelle de la sonde (en-tête Authorization: Bearer …).";

export async function createSensorAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("haccp.manage");
  let r: Awaited<ReturnType<typeof createSensor>>;
  try {
    r = await createSensor(s.ctx, { equipmentId: str(f, "equipmentId"), name: str(f, "name"), keepEveryMinutes: str(f, "keepEveryMinutes") || "15",
      alertAfterMinutes: str(f, "alertAfterMinutes") || "0", silentAfterMinutes: str(f, "silentAfterMinutes") || "120", gatewayId: str(f, "gatewayId") || null, externalId: str(f, "externalId") || null });
  } catch (e) { return toError(e); }
  revalidatePath("/haccp", "layout");
  if (r.sensor.gatewayId) return { status: "success", message: `Sonde « ${r.sensor.name} » rattachée à la passerelle : ses prochaines mesures deviennent des relevés.` };
  return { status: "success", message: `Sonde « ${r.sensor.name} » ajoutée.`, link: r.token, linkLabel: TOKEN_LABEL };
}

export async function sensorSettingsAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("haccp.manage");
  try {
    await updateSensorSettings(s.ctx, str(f, "id"), { keepEveryMinutes: str(f, "keepEveryMinutes"), alertAfterMinutes: str(f, "alertAfterMinutes"), silentAfterMinutes: str(f, "silentAfterMinutes") });
  } catch (e) { return toError(e); }
  revalidatePath("/haccp", "layout");
  return { status: "success", message: "Réglages de la sonde enregistrés." };
}

export async function createGatewayAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("haccp.manage");
  let r: Awaited<ReturnType<typeof createGateway>>;
  try { r = await createGateway(s.ctx, { establishmentId: str(f, "establishmentId"), vendor: str(f, "vendor") as SensorVendor, name: str(f, "name") }); } catch (e) { return toError(e); }
  revalidatePath("/haccp", "layout");
  const base = process.env.APP_URL ? process.env.APP_URL.replace(/\/$/, "") : process.env.ALTAIR_DOMAIN && /^[a-z0-9.-]+$/i.test(process.env.ALTAIR_DOMAIN) ? `https://${process.env.ALTAIR_DOMAIN}` : "https://<adresse d'ALTAIR>";
  const url = `${base}/api/haccp/sondes/${r.gateway.vendor}/${r.token}${r.gateway.vendor === "shelly" ? "?device=NOM_DU_CAPTEUR&tC=${ev.tC}" : ""}`;
  return { status: "success", message: `Passerelle « ${r.gateway.name} » créée.`, link: url, linkLabel: "Adresse à coller chez le fabricant, montrée une seule fois (elle contient le jeton : ne la partagez pas)." };
}

export async function archiveGatewayAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("haccp.manage");
  const archived = f.get("archived") === "1";
  try { await setGatewayArchived(s.ctx, str(f, "id"), archived); } catch (e) { return toError(e); }
  revalidatePath("/haccp", "layout");
  return { status: "success", message: archived ? "Passerelle archivée : ses mesures sont refusées." : "Passerelle réactivée." };
}

export async function excursionMaintenanceAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("haccp.record");
  let r: Awaited<ReturnType<typeof excursionToMaintenance>>;
  try { r = await excursionToMaintenance(s.ctx, str(f, "id")); } catch (e) { return toError(e); }
  revalidatePath("/haccp", "layout");
  revalidatePath("/maintenance", "layout");
  return { status: "success", message: r.created ? "Panne déclarée et liée au dépassement : la maintenance est prévenue." : "Une panne est déjà liée à ce dépassement." };
}

export async function rotateSensorAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("haccp.manage");
  let token: string;
  try { token = await rotateSensorToken(s.ctx, str(f, "id")); } catch (e) { return toError(e); }
  revalidatePath("/haccp", "layout");
  return { status: "success", message: "Nouveau jeton créé : l'ancien ne fonctionne plus.", link: token, linkLabel: TOKEN_LABEL };
}

export async function archiveSensorAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("haccp.manage");
  const archived = f.get("archived") === "1";
  try { await setSensorArchived(s.ctx, str(f, "id"), archived); } catch (e) { return toError(e); }
  revalidatePath("/haccp", "layout");
  return { status: "success", message: archived ? "Sonde archivée : ses mesures sont refusées." : "Sonde réactivée." };
}

export async function simulateSensorAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("haccp.manage");
  let r: Awaited<ReturnType<typeof simulateSensorReading>>;
  try { r = await simulateSensorReading(s.ctx, str(f, "id"), str(f, "temperature")); } catch (e) { return toError(e); }
  revalidatePath("/haccp", "layout");
  return { status: "success", message: !r.stored ? "Mesure reçue, non conservée (une mesure conforme par intervalle)." : r.conform ? "Mesure conforme enregistrée comme relevé." : "Mesure hors plage enregistrée : action corrective ouverte au registre." };
}

export async function closeCorrectiveActionAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("haccp.record");
  try { await closeCorrectiveAction(s.ctx, str(f, "id"), str(f, "actionTaken")); } catch (e) { return toError(e); }
  revalidatePath("/haccp", "layout");
  return { status: "success", message: "Action corrective close et tracée." };
}

export async function reportCorrectiveActionAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("haccp.record");
  try { await reportCorrectiveAction(s.ctx, { establishmentId: str(f, "establishmentId"), title: str(f, "title"), detail: str(f, "detail") }); } catch (e) { return toError(e); }
  revalidatePath("/haccp", "layout");
  return { status: "success", message: "Écart enregistré au registre des actions correctives." };
}
