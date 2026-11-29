import { currentSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { readStudioPhoto } from "@/lib/services/studio";

/** Photo d'un visuel du Studio : servie seulement aux personnes qui ont accès à l'établissement. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await currentSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx.role, "marketing.view")) return new Response("Accès refusé", { status: 403 });
  try {
    const { data, mime } = await readStudioPhoto(s.ctx, (await params).id);
    return new Response(new Uint8Array(data), { headers: { "Content-Type": mime, "Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline" } });
  } catch { return new Response("Photo introuvable", { status: 404 }); }
}
