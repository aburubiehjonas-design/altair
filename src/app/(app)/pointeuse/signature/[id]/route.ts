import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { clockEventSignature } from "@/lib/services/team/clock-preuves";
import { personalPhotoHeaders } from "@/lib/services/haccp/photo-proof";
import { fileFailure } from "@/lib/http/file-failure";

/** Signature tracée sur la borne au pointage : servie au responsable de l'établissement seulement (31 jours au plus). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "clock.manage")) return new Response("Accès refusé", { status: 403 });
  try {
    const p = await clockEventSignature(s.ctx, (await params).id);
    if (!p) return new Response("Signature introuvable ou effacée (31 jours)", { status: 404 });
    return new Response(new Uint8Array(p.data), { headers: personalPhotoHeaders(p.mime) });
  } catch (e) {
    return fileFailure(e, "pointeuse/signature", "Signature introuvable");
  }
}
