import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { readChecklistPhoto } from "@/lib/services/haccp/haccp-listes-controle";
import { photoHeaders } from "@/lib/services/haccp/photo-proof";
import { fileFailure } from "@/lib/http/file-failure";
import { photoOuMiniature } from "@/lib/files/miniature";

/** Photo de preuve d'un point de liste de contrôle : servie seulement aux personnes qui ont accès à l'établissement. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string; index: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "haccp.view")) return new Response("Accès refusé", { status: 403 });
  const { id, index } = await params;
  if (!/^\d{1,2}$/.test(index)) return new Response("Photo introuvable", { status: 404 });
  try {
    const photo = await readChecklistPhoto(s.ctx, id, Number(index));
    const { data, mime } = await photoOuMiniature(req, `checklist/${id}/${Number(index)}`, photo.data, photo.mime);
    return new Response(new Uint8Array(data), { headers: photoHeaders(mime) });
  } catch (e) {
    return fileFailure(e, "haccp/checklists/resultats/photo", "Photo introuvable");
  }
}
