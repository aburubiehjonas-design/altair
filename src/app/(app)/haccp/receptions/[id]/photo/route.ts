import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { readReceptionPhoto } from "@/lib/services/haccp/haccp-livraisons-lecture";
import { photoHeaders } from "@/lib/services/haccp/photo-proof";
import { fileFailure } from "@/lib/http/file-failure";

/** Photo d'un contrôle à réception : servie seulement aux personnes qui ont accès à l'établissement. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "haccp.view")) return new Response("Accès refusé", { status: 403 });
  try {
    const { data, mime } = await readReceptionPhoto(s.ctx, (await params).id);
    return new Response(new Uint8Array(data), { headers: photoHeaders(mime) });
  } catch (e) {
    return fileFailure(e, "haccp/receptions/photo", "Photo introuvable");
  }
}
