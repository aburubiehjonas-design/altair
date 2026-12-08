import { routeSession } from "@/lib/auth/session";
import { readBackgroundAdmin } from "@/lib/services/poster-backgrounds";
import { photoHeaders } from "@/lib/services/photo-proof";

/** Fond d'affiche pour Admin ALTAIR (super-administrateur, relu en base). `mini=1` : vignette. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.user) return new Response("Introuvable", { status: 404 });
  try {
    const { data, mime } = await readBackgroundAdmin(s.user.id, (await params).id, new URL(req.url).searchParams.get("mini") === "1");
    return new Response(new Uint8Array(data), { headers: photoHeaders(mime) });
  } catch { return new Response("Introuvable", { status: 404 }); }
}
