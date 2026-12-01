import { currentSession } from "@/lib/auth/session";
import { readDishPhoto } from "@/lib/services/dish-quality";
import { photoHeaders } from "@/lib/services/photo-proof";

/** Photo d'un contrôle qualité (?id=…) ; droits vérifiés par le service. */
export async function GET(req: Request) {
  const s = await currentSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  try {
    const p = await readDishPhoto(s.ctx, new URL(req.url).searchParams.get("id") ?? "");
    return new Response(new Uint8Array(p.data), { headers: photoHeaders(p.mime) });
  } catch { return new Response("Photo introuvable", { status: 404 }); }
}
