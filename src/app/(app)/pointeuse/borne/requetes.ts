import "server-only";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import QRCode from "qrcode";
import { ZodError } from "zod";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { PlanningError } from "@/lib/services/team/planning-commun";
import { ClockError } from "@/lib/services/team/clock-commun";
import { kioskPhotoNeeded } from "@/lib/services/team/clock-preuves";
import { kioskQrToken } from "@/lib/services/team/clock-qr";
import { punch } from "@/lib/services/team/clock";
import { punchOffline } from "@/lib/services/team/clock-hors-ligne";
import { publicOrigin } from "@/lib/http/public-origin";
import type { ClockKind } from "@/lib/team/clock";

/** Demandes de la borne, communes à la route /tablette/borne et aux actions (tablettes ouvertes avant cette route). */
export type KioskResult =
  { ok: true; firstName: string; kind: ClockKind; time: string } | { ok: false; message: string; panne?: true };

const isRefusal = (e: unknown) =>
  e instanceof ZodError || e instanceof ClockError || e instanceof PlanningError || e instanceof PermissionDeniedError;

export function clockErrorMessage(e: unknown, tag: string): string {
  if (e instanceof ZodError) return [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ");
  if (e instanceof ClockError || e instanceof PlanningError || e instanceof PermissionDeniedError) return e.message;
  console.error(`[pointeuse:${tag}]`, e);
  return "Erreur technique : rien n'a été enregistré. Réessayez dans un instant.";
}

const MAX_SIGNATURE = 82_000;
const image = (v: unknown, max: number) => (typeof v === "string" && v.length <= max ? Buffer.from(v, "base64") : null);

export type PunchInput = {
  establishmentId: string;
  employeeId: string;
  kind: ClockKind;
  photo?: string | null;
  signature?: string | null;
  mealTaken?: boolean | null;
};
export async function kioskPunchRequest(ctx: AccessContext, input: PunchInput): Promise<KioskResult> {
  try {
    // Pas de code sur la borne (choix du porteur, 2026-12-01) : signature à chaque pointage, photo selon le réglage (v0.412).
    const r = await punch(
      ctx,
      { establishmentId: input.establishmentId, employeeId: input.employeeId, kind: input.kind },
      new Date(),
      undefined,
      image(input.photo, 420_000),
      {
        signature: image(input.signature, MAX_SIGNATURE),
        mealTaken: typeof input.mealTaken === "boolean" ? input.mealTaken : null,
      },
    );
    revalidatePath("/pointeuse");
    return { ok: true, firstName: r.firstName, kind: r.kind, time: r.time };
  } catch (e) {
    const message = clockErrorMessage(e, "borne");
    // Panne d'ALTAIR et non refus : la tablette garde le pointage et le renvoie, au lieu de le laisser perdre.
    return isRefusal(e) ? { ok: false, message } : { ok: false, message, panne: true };
  }
}

/** A-28 (v0.560) : la borne demande au serveur si ce pointage est photographié (tirage côté serveur). */
export async function kioskPhotoRequest(
  ctx: AccessContext,
  input: { establishmentId: string; employeeId: string; kind: ClockKind },
): Promise<boolean | null> {
  try {
    return await kioskPhotoNeeded(ctx, input);
  } catch (e) {
    console.error("[pointeuse:photo-demandee]", e);
    return null;
  }
}

export type OfflineInput = {
  establishmentId: string;
  employeeId: string;
  kind: ClockKind;
  at: string;
  signature?: string;
  mealTaken?: boolean;
};
export type OfflineResult = { sent: number; refused: { index: number; message: string }[]; retry: number[] };
export async function kioskOfflineRequest(ctx: AccessContext, items: unknown): Promise<OfflineResult> {
  let sent = 0;
  const refused: OfflineResult["refused"] = [];
  const retry: number[] = [];
  for (const [index, it] of ((Array.isArray(items) ? items : []) as OfflineInput[]).slice(0, 200).entries()) {
    try {
      // Ligne abîmée dans la mémoire de la tablette : refusée par la validation, jamais renvoyée sans fin.
      const { signature, ...punchInput } = (it ?? {}) as OfflineInput;
      await punchOffline(ctx, punchInput, new Date(), undefined, image(signature, MAX_SIGNATURE));
      sent++;
    } catch (e) {
      const message = clockErrorMessage(e, "hors_ligne");
      // Refus motivé : le responsable saisit à la main. Panne passagère (base, serveur) : le pointage reste sur la
      // tablette et repart à l'envoi suivant, il n'est jamais effacé sans avoir été enregistré.
      if (isRefusal(e)) refused.push({ index, message });
      else retry.push(index);
    }
  }
  if (sent) revalidatePath("/pointeuse");
  return { sent, refused, retry };
}

export type QrResult = { svg: string; url: string; refreshInMs: number } | null;
/** QR code de la borne (image SVG) ; null si la fonction est coupée. */
export async function kioskQrRequest(ctx: AccessContext, establishmentId: string): Promise<QrResult> {
  try {
    const t = await kioskQrToken(ctx, establishmentId);
    if (!t) return null;
    const url = `${publicOrigin(await headers())}/moi/pointer?b=${establishmentId}&t=${encodeURIComponent(t.token)}`;
    return {
      svg: await QRCode.toString(url, { type: "svg", margin: 1 }),
      url,
      refreshInMs: Math.max(1000, t.refreshInMs),
    };
  } catch (e) {
    clockErrorMessage(e, "qr");
    return null;
  }
}
