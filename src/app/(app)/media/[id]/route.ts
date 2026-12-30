import { routeSession } from "@/lib/auth/session";
import { readMedia, readMediaThumb } from "@/lib/services/marketing/media";
import { photoHeaders } from "@/lib/services/haccp/photo-proof";
import { photoCoupee } from "@/lib/images/photo-coupee";
import { fileFailure } from "@/lib/http/file-failure";

/**
 * Photo de la médiathèque : servie seulement aux personnes qui voient le Studio ou les fiches techniques, et l'établissement.
 * `?vignette=1` : miniature légère pour les grilles (la photo entière si elle ne peut pas être réduite, un refus si le fichier est coupé).
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  try {
    const { id } = await params;
    const small = new URL(req.url).searchParams.get("vignette") === "1";
    const thumb = small ? await readMediaThumb(s.ctx, id) : null;
    const { data, mime } = thumb ?? (await readMedia(s.ctx, id));
    // Fichier coupé : le navigateur le « charge » sans erreur et laisse un cadre blanc. Un refus fait dire « Photo illisible » (C04-461).
    if (small && !thumb && photoCoupee(data)) return new Response("Photo illisible", { status: 404 });
    return new Response(new Uint8Array(data), { headers: photoHeaders(mime) });
  } catch (e) {
    return fileFailure(e, "media", "Photo introuvable");
  }
}
