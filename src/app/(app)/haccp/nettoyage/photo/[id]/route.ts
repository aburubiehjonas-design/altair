import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { readCleaningPhoto } from "@/lib/services/haccp/haccp-nettoyage-releves";
import { photoHeaders } from "@/lib/services/haccp/photo-proof";
import { fileFailure } from "@/lib/http/file-failure";

/** Photo facultative d'un poste nettoyé : servie seulement aux personnes qui ont accès à l'établissement. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "haccp.view")) return new Response("Accès refusé", { status: 403 });
  const { id } = await params;
  try {
    const { data, mime } = await readCleaningPhoto(s.ctx, id);
    return new Response(new Uint8Array(data), { headers: photoHeaders(mime) });
  } catch (e) {
    return fileFailure(e, "haccp/nettoyage/photo", "Photo introuvable");
  }
}
