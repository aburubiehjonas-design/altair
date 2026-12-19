"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { PlanningError } from "@/lib/services/team/planning";
import {
  ClockError,
  addManualEvent,
  applyToPlanning,
  approveEvent,
  cancelEvent,
  kioskQrToken,
  punch,
  punchOffline,
  punchQr,
  setPhoneSettings,
  setPhotoMode,
  setQrEnabled,
  kioskPhotoNeeded,
} from "@/lib/services/team/clock";
import { headers } from "next/headers";
import { EmargementError, kioskBoard, reopenEmargement, validateEmargement } from "@/lib/services/team/emargement";
import QRCode from "qrcode";
import { CLOCK_KIND_LABEL, type ClockKind } from "@/lib/team/clock";
import { parseCoordinate } from "@/lib/team/geofence";
import type { FormState } from "@/components/ui/action-form";
import { publicOrigin } from "@/lib/http/public-origin";
import { pluriel } from "@/lib/format/pluriel";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
type Perm = "clock.kiosk" | "clock.manage";

function errorMessage(e: unknown, tag: string): string {
  if (e instanceof ZodError) return [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ");
  if (e instanceof ClockError || e instanceof PlanningError || e instanceof PermissionDeniedError) return e.message;
  console.error(`[pointeuse:${tag}]`, e);
  return "Erreur technique : rien n'a été enregistré.";
}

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
    return { status: "error", message: errorMessage(e, tag) };
  }
  revalidatePath("/pointeuse", "layout");
  revalidatePath("/planning");
  return { status: "success", message };
}

export async function manualEventAction(_p: FormState, f: FormData): Promise<FormState> {
  return run("clock.manage", "manual", async (ctx) => {
    const r = await addManualEvent(ctx, {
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
  return run("clock.manage", "cancel", async (ctx) => {
    await cancelEvent(ctx, str(f, "id"), str(f, "reason"));
    return "Pointage annulé (reste visible avec le motif).";
  });
}
export async function approveEventAction(_p: FormState, f: FormData): Promise<FormState> {
  return run("clock.manage", "approve", async (ctx) => {
    await approveEvent(ctx, str(f, "id"));
    return "Pointage validé.";
  });
}
export async function applyPlanningAction(_p: FormState, f: FormData): Promise<FormState> {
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

/* Borne : réponses structurées pour l'écran tactile. */
export type KioskResult =
  { ok: true; firstName: string; kind: ClockKind; time: string } | { ok: false; message: string };

export async function kioskPunchAction(input: {
  establishmentId: string;
  employeeId: string;
  kind: ClockKind;
  photo?: string | null;
  signature?: string | null;
  mealTaken?: boolean | null;
}): Promise<KioskResult> {
  const s = await requirePage("clock.kiosk");
  try {
    // Pas de code sur la borne (choix du porteur, 2026-12-01) : signature à chaque pointage, photo selon le réglage (v0.412).
    const raw =
      typeof input.photo === "string" && input.photo.length <= 420_000 ? Buffer.from(input.photo, "base64") : null;
    const sign =
      typeof input.signature === "string" && input.signature.length <= 82_000
        ? Buffer.from(input.signature, "base64")
        : null;
    const r = await punch(
      s.ctx,
      { establishmentId: input.establishmentId, employeeId: input.employeeId, kind: input.kind },
      new Date(),
      undefined,
      raw,
      { signature: sign, mealTaken: typeof input.mealTaken === "boolean" ? input.mealTaken : null },
    );
    revalidatePath("/pointeuse");
    return { ok: true, firstName: r.firstName, kind: r.kind, time: r.time };
  } catch (e) {
    return { ok: false, message: errorMessage(e, "borne") };
  }
}

/** A-28 (v0.560) : la borne demande au serveur si ce pointage est photographié (tirage côté serveur). */
export async function kioskPhotoNeededAction(input: {
  establishmentId: string;
  employeeId: string;
  kind: ClockKind;
}): Promise<boolean | null> {
  const s = await requirePage("clock.kiosk");
  try {
    return await kioskPhotoNeeded(s.ctx, input);
  } catch {
    return null;
  }
}

export async function kioskOfflineAction(
  items: { establishmentId: string; employeeId: string; kind: ClockKind; at: string; signature?: string }[],
): Promise<{ sent: number; rejected: string[] }> {
  const s = await requirePage("clock.kiosk");
  let sent = 0;
  const rejected: string[] = [];
  for (const it of items.slice(0, 200)) {
    try {
      const { signature, ...punchInput } = it;
      const sign =
        typeof signature === "string" && signature.length <= 82_000 ? Buffer.from(signature, "base64") : null;
      await punchOffline(s.ctx, punchInput, new Date(), undefined, sign);
      sent++;
    } catch (e) {
      rejected.push(errorMessage(e, "hors_ligne"));
    }
  }
  if (sent) revalidatePath("/pointeuse");
  return { sent, rejected };
}

export async function kioskBoardAction(establishmentId: string) {
  const s = await requirePage("clock.kiosk");
  return kioskBoard(s.ctx, establishmentId);
}

/* Photo à la borne (v0.412, audit RH-002) */
export async function setPhotoModeAction(_p: FormState, f: FormData): Promise<FormState> {
  const mode = str(f, "photoMode");
  return run("clock.manage", "photo_mode", async (ctx) => {
    await setPhotoMode(ctx, str(f, "establishmentId"), mode, undefined, str(f, "photoReason"));
    return "Réglage de la photo enregistré.";
  });
}

/* Pointage par QR code */
export async function setQrAction(_p: FormState, f: FormData): Promise<FormState> {
  const enabled = str(f, "enabled") === "1";
  return run("clock.manage", "qr", async (ctx) => {
    await setQrEnabled(ctx, str(f, "establishmentId"), enabled);
    return enabled
      ? "Pointage par QR code activé : le code s'affiche sur la borne."
      : "Pointage par QR code désactivé.";
  });
}

/** QR code de la borne (image SVG) ; null si la fonction est coupée. */
export async function kioskQrAction(
  establishmentId: string,
): Promise<{ svg: string; url: string; refreshInMs: number } | null> {
  const s = await requirePage("clock.kiosk");
  try {
    const t = await kioskQrToken(s.ctx, establishmentId);
    if (!t) return null;
    const h = await headers();
    const origin = publicOrigin(h);
    const url = `${origin}/moi/pointer?b=${establishmentId}&t=${encodeURIComponent(t.token)}`;
    return {
      svg: await QRCode.toString(url, { type: "svg", margin: 1 }),
      url,
      refreshInMs: Math.max(1000, t.refreshInMs),
    };
  } catch (e) {
    errorMessage(e, "qr");
    return null;
  }
}

export async function qrPunchAction(_p: FormState, f: FormData): Promise<FormState> {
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
    return { status: "error", message: errorMessage(e, "qr") };
  }
}

/* Pointage par téléphone et report automatique */
export async function setPhoneSettingsAction(_p: FormState, f: FormData): Promise<FormState> {
  const latRaw = str(f, "lat").trim(),
    lngRaw = str(f, "lng").trim();
  const lat = latRaw ? parseCoordinate(latRaw, "lat") : null,
    lng = lngRaw ? parseCoordinate(lngRaw, "lng") : null;
  if ((latRaw && lat === null) || (lngRaw && lng === null))
    return { status: "error", message: "Coordonnées invalides : degrés décimaux, par exemple 48.856600 et 2.352200." };
  const radius = str(f, "radiusM").trim();
  return run("clock.manage", "telephone", async (ctx) => {
    await setPhoneSettings(ctx, str(f, "establishmentId"), {
      phoneEnabled: str(f, "phoneEnabled") === "1",
      lat,
      lng,
      radiusM: radius ? Number(radius) : null,
      autoApply: str(f, "autoApply") === "1",
    });
    return "Réglages enregistrés.";
  });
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
    return { ok: false, message: e instanceof EmargementError ? e.message : errorMessage(e, "emargement") };
  }
}
export async function reopenEmargementAction(_p: FormState, f: FormData): Promise<FormState> {
  return run("clock.manage", "emargement", async (ctx) => {
    await reopenEmargement(ctx, str(f, "shiftId"), str(f, "reason"));
    return "Shift rouvert : il repasse « à traiter ».";
  });
}
