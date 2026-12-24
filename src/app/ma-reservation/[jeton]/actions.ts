"use server";
import { revalidatePath } from "next/cache";
import { requestMeta } from "@/lib/auth/session";
import { SelfServiceError, publicCancelReservation } from "@/lib/services/reservations/reservation-self-service";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { asForm } from "@/lib/web/action-args";

export type CancelState = { status: "idle" | "done" | "error"; message: string | null; emailed?: boolean };

export async function cancelAction(_p: CancelState, f: FormData): Promise<CancelState> {
  f = asForm(f);
  const token = String(f.get("token") ?? "");
  try {
    const r = await publicCancelReservation(token, await requestMeta());
    deliverAfterResponse(r.organizationId);
    revalidatePath(`/ma-reservation/${encodeURIComponent(token)}`);
    return { status: "done", message: null, emailed: r.emailed };
  } catch (e) {
    if (e instanceof SelfServiceError) return { status: "error", message: e.message };
    console.error("[annulation par le client]", e);
    return { status: "error", message: "Erreur technique : réessayez ou contactez le restaurant." };
  }
}
