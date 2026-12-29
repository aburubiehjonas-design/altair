import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { readTracePhoto, readTracePhotoThumb } from "@/lib/services/haccp/haccp-trace-lecture";
import { fileFailure } from "@/lib/http/file-failure";

/**
 * Photo d'étiquette : servie seulement aux personnes qui ont accès à l'établissement. `?taille=miniature` : miniature de
 * 320 px pour les listes (PERF-11) ; la photo entière s'ouvre au clic.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "haccp.view")) return new Response("Accès refusé", { status: 403 });
  const thumb = new URL(req.url).searchParams.get("taille") === "miniature";
  try {
    const id = (await params).id;
    const { data, mime } = thumb ? await readTracePhotoThumb(s.ctx, id) : await readTracePhoto(s.ctx, id);
    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": mime,
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": "inline",
      },
    });
  } catch (e) {
    return fileFailure(e, "haccp/tracabilite/photo", "Photo introuvable");
  }
}
