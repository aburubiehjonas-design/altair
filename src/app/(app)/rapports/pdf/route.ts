import { currentSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { ReportError, managementReport, reportPdf } from "@/lib/services/reports";
import { getOrganization } from "@/lib/services/structure";
import { reportQuery, spOf } from "../query";

export async function GET(req: Request) {
  const s = await currentSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx.role, "dashboard.view")) return new Response("Accès refusé", { status: 403 });
  const q = await reportQuery(s.ctx, spOf(req.url));
  try {
    const r = await managementReport(s.ctx, q.scope.selection, q.period, q.today);
    const bytes = await reportPdf(r, (await getOrganization(s.ctx))?.name ?? "ALTAIR");
    const dl = new URL(req.url).searchParams.get("dl") === "1";
    return new Response(Buffer.from(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `${dl ? "attachment" : "inline"}; filename="altair-rapport-${q.period.from}-${q.period.to}.pdf"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  } catch (e) {
    if (e instanceof ReportError) return new Response(e.message, { status: 404 });
    throw e;
  }
}
