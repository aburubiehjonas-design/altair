import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { zipStream } from "@/lib/files/zip";
import { retentionArchive } from "@/lib/services/retention-archive";
import { todayParis } from "@/lib/web/scope";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (body: string, status: number) => new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/** Archive de conservation (REG-009) : à télécharger avant de supprimer l'établissement. Tracée dans le journal d'audit. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return text("Non authentifié", 401);
  const { id } = await params;
  if (!UUID.test(id)) return text("Établissement invalide.", 400);
  const today = todayParis();
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  try {
    const out = await retentionArchive(s.ctx, id, { today, ip });
    return new Response(zipStream(out.entries), { headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="altair-archive-conservation-${today}.zip"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  } catch (error) {
    if (error instanceof PermissionDeniedError) return text("Accès refusé", 403);
    if (error instanceof HaccpError) return text(error.message, 422);
    throw error;
  }
}
