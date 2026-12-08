import { routeSession } from "@/lib/auth/session";
import { readBackground } from "@/lib/services/poster-backgrounds";
import { photoHeaders } from "@/lib/services/photo-proof";

/** Fond d'affiche (v0.270) : servi seulement s'il est destiné à l'établissement `e` (ou déjà posé sur une de ses affiches). `mini=1` : vignette. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  const q = new URL(req.url).searchParams;
  try {
    const { data, mime } = await readBackground(s.ctx, q.get("e") ?? "", (await params).id, q.get("mini") === "1");
    return new Response(new Uint8Array(data), { headers: photoHeaders(mime) });
  } catch { return new Response("Fond introuvable", { status: 404 }); }
}
