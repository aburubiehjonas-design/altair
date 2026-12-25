import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { personalPhotoHeaders } from "@/lib/services/haccp/photo-proof";
import { readVisitSignature } from "@/lib/services/haccp/pest-control";
import { fileFailure } from "@/lib/http/file-failure";

/** Signature tracée du technicien (PNG). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "haccp.view")) return new Response("Accès refusé", { status: 403 });
  try {
    const png = await readVisitSignature(s.ctx, (await params).id);
    if (!png) return new Response("Signature introuvable", { status: 404 });
    return new Response(new Uint8Array(png), {
      headers: personalPhotoHeaders("image/png"),
    });
  } catch (e) {
    return fileFailure(e, "haccp/nuisibles/signature", "Signature introuvable");
  }
}
