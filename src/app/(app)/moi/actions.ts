"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { ClockError, punchPhone, punchPhoneOffline } from "@/lib/services/team/clock";
import { CLOCK_KIND_LABEL, type ClockKind } from "@/lib/team/clock";
import { asText } from "@/lib/web/action-args";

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

/**
 * Pointages du téléphone gardés sans réseau (PERF-17, v0.643), envoyés au retour du réseau : « à valider » par un
 * responsable. Rend les pointages acceptés (doublons compris) et le motif de chaque refus.
 */
export async function phoneOfflineAction(
  items: {
    id: string;
    establishmentId: string;
    kind: ClockKind;
    at: string;
    position: { lat: number; lng: number; accuracy: number } | null;
    signature: string;
  }[],
  userId: string,
): Promise<{ done: string[]; rejected: { id: string; message: string }[] }> {
  userId = asText(userId);
  const s = await requirePage("self.view");
  // Page restée ouverte alors qu'un autre compte s'est connecté : rien n'est envoyé ni retiré, la file attend son salarié.
  if (s.user.id !== userId) return { done: [], rejected: [] };
  const done: string[] = [];
  const rejected: { id: string; message: string }[] = [];
  for (const it of (Array.isArray(items) ? items : []).slice(0, 20)) {
    try {
      const b64 =
        typeof it.signature === "string" && it.signature.startsWith("data:image/png;base64,")
          ? it.signature.slice(22)
          : "";
      const sign = b64 && b64.length <= 82_000 ? Buffer.from(b64, "base64") : null;
      await punchPhoneOffline(
        s.ctx,
        { establishmentId: it.establishmentId, kind: it.kind, at: it.at, position: it.position },
        new Date(),
        undefined,
        sign,
      );
      done.push(String(it.id));
    } catch (e) {
      if (e instanceof ClockError || e instanceof PermissionDeniedError || e instanceof ZodError)
        rejected.push({ id: String(it.id), message: e instanceof ZodError ? "Pointage invalide." : e.message });
      else throw e;
    }
  }
  if (done.length) {
    revalidatePath("/moi/pointer");
    revalidatePath("/pointeuse", "layout");
  }
  return { done, rejected };
}
