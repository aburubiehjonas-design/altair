import { routeSession } from "@/lib/auth/session";
import { readDishPhoto } from "@/lib/services/compliance/dish-quality";
import { fileFailure } from "@/lib/http/file-failure";
import { photoHeaders } from "@/lib/services/haccp/photo-proof";

/** Photo d'un contrôle qualité (?id=…) ; droits vérifiés par le service. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  try {
    const p = await readDishPhoto(s.ctx, new URL(req.url).searchParams.get("id") ?? "");
    return new Response(new Uint8Array(p.data), { headers: photoHeaders(p.mime) });
  } catch (e) {
    return fileFailure(e, "haccp/qualite/photo", "Photo introuvable");
  }
}
