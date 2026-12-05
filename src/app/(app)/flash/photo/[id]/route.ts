import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { readFlashPhoto } from "@/lib/services/flash";
import { photoHeaders } from "@/lib/services/photo-proof";

/** Photo d'un Flash : servie seulement aux personnes qui voient les Flash de l'établissement. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "flash.view")) return new Response("Accès refusé", { status: 403 });
  try {
    const { data, mime } = await readFlashPhoto(s.ctx, (await params).id);
    return new Response(new Uint8Array(data), { headers: photoHeaders(mime) });
  } catch { return new Response("Photo introuvable", { status: 404 }); }
}
