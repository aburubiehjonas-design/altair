import { currentSession } from "@/lib/auth/session";
import { readMedia } from "@/lib/services/media";
import { photoHeaders } from "@/lib/services/photo-proof";

/** Photo de la médiathèque : servie seulement aux personnes qui voient le Studio ou les fiches techniques, et l'établissement. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await currentSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  try {
    const { data, mime } = await readMedia(s.ctx, (await params).id);
    return new Response(new Uint8Array(data), { headers: photoHeaders(mime) });
  } catch { return new Response("Photo introuvable", { status: 404 }); }
}
