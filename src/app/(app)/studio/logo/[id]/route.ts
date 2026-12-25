import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { readStudioLogo } from "@/lib/services/marketing/studio";
import { fileFailure } from "@/lib/http/file-failure";

/** Logo de l'établissement pour le Studio (l'identifiant est celui de l'établissement). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "marketing.view")) return new Response("Accès refusé", { status: 403 });
  try {
    const { data, mime } = await readStudioLogo(s.ctx, (await params).id);
    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": mime,
        "Cache-Control": "private, no-cache",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": "inline",
      },
    });
  } catch (e) {
    return fileFailure(e, "studio/logo", "Logo introuvable");
  }
}
