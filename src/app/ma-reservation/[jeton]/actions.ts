"use server";
import { requestMeta } from "@/lib/auth/session";
import { SelfServiceError, publicCancelReservation } from "@/lib/services/reservations/reservation-self-service";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { asForm } from "@/lib/web/action-args";

export type CancelState = { status: "idle" | "done" | "error"; message: string | null };

export async function cancelAction(_p: CancelState, f: FormData): Promise<CancelState> {
  f = asForm(f);
  try {
    const r = await publicCancelReservation(String(f.get("token") ?? ""), await requestMeta());
    deliverAfterResponse(r.organizationId);
    return { status: "done", message: null };
  } catch (e) {
    if (e instanceof SelfServiceError) return { status: "error", message: e.message };
    console.error("[annulation par le client]", e);
    return { status: "error", message: "Erreur technique : réessayez ou contactez le restaurant." };
  }
}
