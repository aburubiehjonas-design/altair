import { clientIpFrom } from "@/lib/web/request-ip";
import { routeSession } from "@/lib/auth/session";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { zipStream } from "@/lib/files/zip";
import { ComplianceError } from "@/lib/services/compliance/compliance";
import { sosDossier } from "@/lib/services/compliance/compliance-sos";
import { todayParis } from "@/lib/web/scope";
import { isCalendarDay } from "@/lib/format/date-heure";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (body: string, status: number) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/** Dossier S.O.S. contrôle (ZIP avec sommaire) pour un organisme et un établissement. Tracé (audit + journal des téléchargements). */
export async function GET(req: Request, { params }: { params: Promise<{ organisme: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return text("Non authentifié", 401);
  if (!hasPermission(s.ctx, "compliance.view") || !hasPermission(s.ctx, "documents.view"))
    return text("Accès refusé", 403);
  const { organisme } = await params;
  const sp = new URL(req.url).searchParams;
  const e = sp.get("e") ?? "",
    from = sp.get("from");
  if (!UUID.test(e)) return text("Établissement invalide.", 400);
  if (from && !isCalendarDay(from)) return text("Date de début invalide.", 400);
  const today = todayParis();
  const ip = clientIpFrom(req.headers.get("x-forwarded-for")) ?? null;
  try {
    const out = await sosDossier(s.ctx, e, organisme, {
      today,
      author: s.user.displayName || s.user.email,
      haccpFrom: from || null,
      ip,
    });
    return new Response(zipStream(out.entries), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="altair-dossier-controle-${out.file.inspector.code}-${today}.zip"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof PermissionDeniedError) return text("Accès refusé", 403);
    if (error instanceof ComplianceError || error instanceof HaccpError) return text(error.message, 422);
    throw error;
  }
}
