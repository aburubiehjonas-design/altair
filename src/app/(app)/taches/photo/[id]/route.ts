import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { readTaskPhoto } from "@/lib/services/steering/tasks";
import { photoHeaders } from "@/lib/services/haccp/photo-proof";

/** Photo de preuve d'une tâche cochée : servie seulement aux personnes qui ont accès à l'établissement. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "tasks.view")) return new Response("Accès refusé", { status: 403 });
  try {
    const { data, mime } = await readTaskPhoto(s.ctx, (await params).id);
    return new Response(new Uint8Array(data), { headers: photoHeaders(mime) });
  } catch {
    return new Response("Photo introuvable", { status: 404 });
  }
}
