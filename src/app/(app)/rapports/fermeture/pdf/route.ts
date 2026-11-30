import { currentSession } from "@/lib/auth/session";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { ReportError, closingReport, closingReportPdf } from "@/lib/services/closing-report";
import { getOrganization } from "@/lib/services/structure";
import { closingQuery, spOf } from "../query";

export async function GET(req: Request) {
  const s = await currentSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx.role, "dashboard.view")) return new Response("Accès refusé", { status: 403 });
  const q = await closingQuery(s.ctx, spOf(req.url));
  if (!q.establishmentId) return new Response("Aucun établissement accessible.", { status: 404 });
  try {
    const r = await closingReport(s.ctx, q.establishmentId, q.day);
    const bytes = await closingReportPdf(r, (await getOrganization(s.ctx))?.name ?? "ALTAIR");
    const dl = new URL(req.url).searchParams.get("dl") === "1";
    return new Response(Buffer.from(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `${dl ? "attachment" : "inline"}; filename="altair-fermeture-${q.day}.pdf"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  } catch (e) {
    if (e instanceof ReportError) return new Response(e.message, { status: 404 });
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    throw e;
  }
}
