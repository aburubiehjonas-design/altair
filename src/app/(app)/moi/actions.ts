"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { ClockError, punchPhone } from "@/lib/services/team/clock";
import { CLOCK_KIND_LABEL, type ClockKind } from "@/lib/team/clock";

/* Pointage depuis le téléphone */
export type PhonePunchResult = { ok: true; message: string } | { ok: false; message: string };
export async function phonePunchAction(input: {
  establishmentId: string;
  kind: ClockKind;
  position: { lat: number; lng: number; accuracy: number } | null;
  /** Signature au doigt (data URL PNG), obligatoire (RH-08). */
  signature: string;
}): Promise<PhonePunchResult> {
  const s = await requirePage("self.view");
  try {
    const { signature, ...punchInput } = input;
    const b64 =
      typeof signature === "string" && signature.startsWith("data:image/png;base64,") ? signature.slice(22) : "";
    const sign = b64 && b64.length <= 82_000 ? Buffer.from(b64, "base64") : null;
    const r = await punchPhone(s.ctx, punchInput, new Date(), undefined, sign);
    revalidatePath("/moi/pointer");
    revalidatePath("/pointeuse", "layout");
    return {
      ok: true,
      message: `${r.firstName}, « ${CLOCK_KIND_LABEL[r.kind]} » enregistrée à ${r.time.replace(":", " h ")}.`,
    };
  } catch (e) {
    if (e instanceof ZodError) return { ok: false, message: "Pointage invalide : rechargez la page." };
    if (e instanceof ClockError || e instanceof PermissionDeniedError) return { ok: false, message: e.message };
    console.error("[pointage téléphone]", e);
    return { ok: false, message: "Erreur technique : rien n'a été enregistré. Pointez sur la borne." };
  }
}
