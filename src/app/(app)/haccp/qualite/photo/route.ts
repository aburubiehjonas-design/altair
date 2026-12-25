import { routeSession } from "@/lib/auth/session";
import { readDishPhoto } from "@/lib/services/compliance/dish-quality";
import { fileFailure } from "@/lib/http/file-failure";
import { photoOuMiniature } from "@/lib/files/miniature";
import { photoHeaders } from "@/lib/services/haccp/photo-proof";

/** Photo d'un contrôle qualité (?id=…) ; droits vérifiés par le service. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  try {
    const id = new URL(req.url).searchParams.get("id") ?? "";
    const p = await readDishPhoto(s.ctx, id);
    const { data, mime } = await photoOuMiniature(req, `qualite/${id}`, p.data, p.mime);
    return new Response(new Uint8Array(data), { headers: photoHeaders(mime) });
  } catch (e) {
    return fileFailure(e, "haccp/qualite/photo", "Photo introuvable");
  }
}
