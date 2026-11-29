import { currentSession } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { ReportError, exportCsv, exportXlsx } from "@/lib/services/reports";
import { reportQuery, spOf } from "../../query";

export async function GET(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const s = await currentSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  const { code } = await params;
  const q = await reportQuery(s.ctx, spOf(req.url));
  try {
    const xlsx = new URL(req.url).searchParams.get("format") === "xlsx";
    const headers = { "Content-Disposition": "", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
    if (xlsx) {
      const { fileName, body } = await exportXlsx(s.ctx, code, q.scope.selection, q.period);
      return new Response(body as BodyInit, { headers: { ...headers, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${fileName}"` } });
    }
    const { fileName, body } = await exportCsv(s.ctx, code, q.scope.selection, q.period);
    return new Response(body, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${fileName}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  } catch (e) {
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    if (e instanceof ReportError) return new Response(e.message, { status: 404 });
    throw e;
  }
}
