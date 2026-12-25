import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { readTrapPlan } from "@/lib/services/haccp/pest-control";
import { fileFailure } from "@/lib/http/file-failure";

/** Plan des pièges : servi seulement aux personnes qui ont accès à l'établissement. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "haccp.view")) return new Response("Accès refusé", { status: 403 });
  try {
    const f = await readTrapPlan(s.ctx, (await params).id);
    if (!f) return new Response("Plan introuvable", { status: 404 });
    return new Response(new Uint8Array(f.bytes), {
      headers: {
        "Content-Type": f.mime,
        "Cache-Control": "private, max-age=600",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": "inline",
        "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
      },
    });
  } catch (e) {
    return fileFailure(e, "haccp/nuisibles/plan", "Plan introuvable");
  }
}
