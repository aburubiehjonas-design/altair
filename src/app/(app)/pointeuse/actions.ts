"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import {
  addManualEvent,
  applyToPlanning,
  approveEvent,
  cancelEvent,
  punchQr,
  setPhotoMode,
  setQrEnabled,
} from "@/lib/services/team/clock";
import { EmargementError, kioskBoard, reopenEmargement, validateEmargement } from "@/lib/services/team/emargement";
import { CLOCK_KIND_LABEL, type ClockKind } from "@/lib/team/clock";
import type { FormState } from "@/components/ui/action-form";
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
type Perm = "clock.kiosk" | "clock.manage";

async function run(
  perm: Perm,
  tag: string,
  fn: (ctx: Awaited<ReturnType<typeof requirePage>>["ctx"]) => Promise<string>,
): Promise<FormState> {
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
    return `${CLOCK_KIND_LABEL[r.kind as ClockKind]} ajoutée.`;
  });
}
export async function cancelEventAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("clock.manage", "cancel", async (ctx) => {
    await cancelEvent(ctx, str(f, "id"), str(f, "reason"));
    return "Pointage annulé (reste visible avec le motif).";
  });
}
export async function approveEventAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("clock.manage", "approve", async (ctx) => {
    await approveEvent(ctx, str(f, "id"));
    return "Pointage validé.";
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

/** Signature envoyée par un champ de formulaire (data URL PNG du SignaturePad), 82 000 caractères au plus. */
function dataUrlBytes(v: string): Buffer | null {
  const b64 = v.startsWith("data:image/png;base64,") ? v.slice(22) : "";
  return b64 && b64.length <= 82_000 ? Buffer.from(b64, "base64") : null;
}

/*
 * Borne : l'écran passe par la route /tablette/borne depuis la v0.893. Ces actions restent pour les tablettes ouvertes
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

export async function kioskQrAction(establishmentId: string): Promise<QrResult> {
  establishmentId = asText(establishmentId);
  const s = await requirePage("clock.kiosk");
  return kioskQrRequest(s.ctx, establishmentId);
}

export async function qrPunchAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("self.view");
  const kind = str(f, "kind") as ClockKind;
  try {
    const r = await punchQr(
      s.ctx,
      { establishmentId: str(f, "establishmentId"), token: str(f, "token"), kind },
      new Date(),
      undefined,
      dataUrlBytes(str(f, "signature")),
    );
    revalidatePath("/pointeuse", "layout");
    revalidatePath("/moi/pointer");
    revalidatePath("/mon-planning/pointer");
    return {
      status: "success",
      message: `${r.firstName}, pointage « ${CLOCK_KIND_LABEL[r.kind]} » enregistré à ${r.time.replace(":", " h ")}.`,
    };
  } catch (e) {
    return { status: "error", message: clockErrorMessage(e, "qr") };
  }
}

/* Émargement (v0.176) : validation des heures réelles, en lot. */
export type EmargementItem = {
  shiftId: string;
  noShow: boolean;
  actualStart: string | null;
  actualEnd: string | null;
  actualBreakMinutes: number | null;
  meals: number;
};
export async function validateEmargementAction(items: EmargementItem[]): Promise<{ ok: boolean; message: string }> {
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
      message: r.errors.length ? `${head} À reprendre : ${[...new Set(r.errors)].slice(0, 3).join(" · ")}` : head,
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
