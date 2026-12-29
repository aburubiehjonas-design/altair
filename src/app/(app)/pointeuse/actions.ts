"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { addManualEvent, approveEvent, cancelEvent, validatedHoursNotice } from "@/lib/services/team/clock-corrections";
import { applyLate, applyToPlanning, approveDay } from "@/lib/services/team/clock-validation";
import { setPhotoMode } from "@/lib/services/team/clock-preuves";
import { setAutoReport } from "@/lib/services/team/report-pointages";
import { setQrEnabled } from "@/lib/services/team/clock-qr";
import { EmargementError, kioskBoard, reopenEmargement, validateEmargement } from "@/lib/services/team/emargement";
import { CLOCK_KIND_LABEL, parisDate, parisHHMM, type ClockKind } from "@/lib/team/clock";
import type { FormState } from "@/components/ui/action-form";
import { logged } from "@/lib/fallback";
import { pluriel } from "@/lib/format/pluriel";
import { asForm, asText } from "@/lib/web/action-args";
import {
  clockErrorMessage,
  kioskOfflineRequest,
  kioskPhotoRequest,
  kioskPunchRequest,
  kioskQrRequest,
  type KioskResult,
  type OfflineInput,
  type PunchInput,
  type QrResult,
} from "./borne/requetes";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
/** Départ de 6 h ajouté à une soirée : le responsable doit voir qu'il compte pour le lendemain matin (tour 17). */
const nextMorning = (r: { at: Date; day: string }) => (parisDate(r.at) > r.day ? " le lendemain matin" : "");
type Ctx = Awaited<ReturnType<typeof requirePage>>["ctx"];
/** Le pointage est déjà enregistré : un report en panne se note au journal, jamais « rien n'a été enregistré ». */
const reportTard = (ctx: Ctx, v: Parameters<typeof applyLate>[1]) =>
  applyLate(ctx, v).catch(logged("pointeuse-report-tard", null));
/** Report du matin déjà passé (tour 26) : les heures complétées depuis partent au planning, et le responsable le lit. */
async function lateNotice(ctx: Ctx, e: { establishmentId: string; day: string; employeeId: string }): Promise<string> {
  const r = await reportTard(ctx, { ...e, employeeIds: [e.employeeId] });
  return r?.applied
    ? " Ses heures sont reportées dans le planning. Pour les changer encore (une pause oubliée, par exemple), rouvrez son shift dans Émargement."
    : "";
}
type Perm = "clock.kiosk" | "clock.manage";

async function run(perm: Perm, tag: string, fn: (ctx: Ctx) => Promise<string>): Promise<FormState> {
  const s = await requirePage(perm);
  let message: string;
  try {
    message = await fn(s.ctx);
  } catch (e) {
    return { status: "error", message: clockErrorMessage(e, tag) };
  }
  revalidatePath("/pointeuse", "layout");
  revalidatePath("/planning");
  return { status: "success", message };
}

export async function manualEventAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("clock.manage", "manual", async (ctx) => {
    const r = await addManualEvent(ctx, {
      establishmentId: str(f, "establishmentId") || undefined,
      employeeId: str(f, "employeeId"),
      kind: str(f, "kind") as ClockKind,
      day: str(f, "day"),
      time: str(f, "time"),
      reason: str(f, "reason"),
      dst: str(f, "dst") === "ete" || str(f, "dst") === "hiver" ? (str(f, "dst") as "ete" | "hiver") : undefined,
    });
    return `Pointage ajouté : ${CLOCK_KIND_LABEL[r.kind as ClockKind].toLowerCase()} à ${parisHHMM(r.at)}${nextMorning(r)}.${(await lateNotice(ctx, r)) || (await validatedHoursNotice(ctx, r))}`;
  });
}
export async function cancelEventAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("clock.manage", "cancel", async (ctx) => {
    const e = await cancelEvent(ctx, str(f, "id"), str(f, "reason"));
    return `Pointage annulé (reste visible avec le motif).${(await lateNotice(ctx, e)) || (await validatedHoursNotice(ctx, e))}`;
  });
}
export async function approveEventAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("clock.manage", "approve", async (ctx) => {
    const e = await approveEvent(ctx, str(f, "id"));
    return `Pointage validé.${(await lateNotice(ctx, e)) || (await validatedHoursNotice(ctx, e))}`;
  });
}
export async function approveDayAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("clock.manage", "approve_day", async (ctx) => {
    const r = await approveDay(ctx, str(f, "establishmentId"), str(f, "day"));
    const names = r.alreadyValidated;
    const late = await reportTard(ctx, {
      establishmentId: str(f, "establishmentId"),
      day: str(f, "day"),
      employeeIds: r.employeeIds,
    });
    const planning = !late
      ? ""
      : `${late.applied ? ` ${pluriel(late.applied, "shift validé")} avec les heures pointées.` : ""}${
          late.skipped.length
            ? ` À valider à la main : ${late.skipped.slice(0, 5).join(" ; ")}${late.skipped.length > 5 ? "…" : ""}.`
            : ""
        }`;
    const aside = r.leftAside
      ? ` ${pluriel(r.leftAside, "pointage")} en double ${r.leftAside > 1 ? "restent" : "reste"} à valider ou annuler à la main.`
      : "";
    return `${pluriel(r.approved, "pointage accepté")}.${planning}${aside}${
      names.length
        ? ` Heures déjà validées, non changées : ${names.slice(0, 5).join(", ")}${names.length > 5 ? ` et ${names.length - 5} de plus` : ""}. Rouvrez leur shift dans Émargement pour les reprendre.`
        : ""
    }`;
  });
}
export async function applyPlanningAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("clock.manage", "apply", async (ctx) => {
    const r = await applyToPlanning(ctx, str(f, "establishmentId"), str(f, "day"));
    const head = r.applied ? `${pluriel(r.applied, "shift validé")} avec les heures pointées.` : "Aucun shift reporté.";
    return r.skipped.length
      ? `${head} À valider à la main : ${r.skipped.slice(0, 5).join(" ; ")}${r.skipped.length > 5 ? "…" : ""}`
      : head;
  });
}

/*
 * Borne : l'écran passe par la route /tablette/borne depuis la v0.894. Ces actions restent pour les tablettes ouvertes
 * avant cette version, qui les appellent jusqu'à leur prochain rechargement.
 */
export async function kioskPunchAction(input: PunchInput): Promise<KioskResult> {
  const s = await requirePage("clock.kiosk");
  return kioskPunchRequest(s.ctx, input);
}

export async function kioskPhotoNeededAction(input: {
  establishmentId: string;
  employeeId: string;
  kind: ClockKind;
}): Promise<boolean | null> {
  const s = await requirePage("clock.kiosk");
  return kioskPhotoRequest(s.ctx, input);
}

export async function kioskOfflineAction(
  items: OfflineInput[],
): Promise<{ sent: number; rejected: string[]; retry: number[] }> {
  if (!Array.isArray(items)) items = [];
  const s = await requirePage("clock.kiosk");
  const r = await kioskOfflineRequest(s.ctx, items);
  return { sent: r.sent, rejected: r.refused.map((x) => x.message), retry: r.retry };
}

export async function kioskBoardAction(establishmentId: string) {
  establishmentId = asText(establishmentId);
  const s = await requirePage("clock.kiosk");
  return kioskBoard(s.ctx, establishmentId);
}

/* Photo à la borne (v0.412, audit RH-002) */
export async function setPhotoModeAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const mode = str(f, "photoMode");
  return run("clock.manage", "photo_mode", async (ctx) => {
    await setPhotoMode(ctx, str(f, "establishmentId"), mode, undefined, str(f, "photoReason"));
    return "Réglage de la photo enregistré.";
  });
}

/* Pointage par QR code */
export async function setQrAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const enabled = str(f, "enabled") === "1";
  return run("clock.manage", "qr", async (ctx) => {
    await setQrEnabled(ctx, str(f, "establishmentId"), enabled);
    return enabled
      ? "Pointage par QR code activé : le code s'affiche sur la borne."
      : "Pointage par QR code désactivé.";
  });
}

export async function setAutoReportAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const enabled = str(f, "enabled") === "1";
  return run("clock.manage", "auto_report", async (ctx) => {
    const r = await setAutoReport(ctx, str(f, "establishmentId"), enabled);
    if (!enabled) return "Report automatique coupé : reportez les heures vous-même dans Pointeuse.";
    return r.takenOver
      ? "Report repris à votre nom : les journées manquantes partent au planning d'ici un quart d'heure."
      : "Report automatique activé : les heures pointées de la veille iront au planning chaque matin à partir de 6 h.";
  });
}

export async function kioskQrAction(establishmentId: string): Promise<QrResult> {
  establishmentId = asText(establishmentId);
  const s = await requirePage("clock.kiosk");
  return kioskQrRequest(s.ctx, establishmentId);
}

/* Émargement (v0.176) : validation des heures réelles, en lot. */
export type EmargementItem = {
  shiftId: string;
  noShow: boolean;
  actualStart: string | null;
  actualEnd: string | null;
  actualBreakMinutes: number | null;
  meals: number;
  vu?: string;
};
export async function validateEmargementAction(
  items: EmargementItem[],
): Promise<{ ok: boolean; message: string; failed?: string[] }> {
  const s = await requirePage("clock.manage");
  try {
    const r = await validateEmargement(s.ctx, Array.isArray(items) ? items.slice(0, 200) : []);
    revalidatePath("/pointeuse", "layout");
    revalidatePath("/planning");
    const head = r.validated
      ? `${pluriel(r.validated, "shift validé")} : la paie prendra ces heures réelles.`
      : "Aucun shift validé.";
    return {
      ok: !r.errors.length,
      failed: r.failed,
      message: r.errors.length
        ? `${head} À reprendre : ${[...new Set(r.errors)].slice(0, 3).join(" · ")}${r.errors.length > 3 ? ` · et ${r.errors.length - 3} de plus` : ""}`
        : head,
    };
  } catch (e) {
    return { ok: false, message: e instanceof EmargementError ? e.message : clockErrorMessage(e, "emargement") };
  }
}
export async function reopenEmargementAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("clock.manage", "emargement", async (ctx) => {
    await reopenEmargement(ctx, str(f, "shiftId"), str(f, "reason"));
    return "Shift rouvert : il repasse « à traiter ».";
  });
}
