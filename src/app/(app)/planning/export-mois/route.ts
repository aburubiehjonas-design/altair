import { routeSession } from "@/lib/auth/session";
import { logGeneratedDownload } from "@/lib/services/file-downloads";
import { requestIp } from "@/lib/web/request-ip";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import { monthPlanningPdf } from "@/lib/services/planning";

/** Planning du mois en PDF pour la comptabilité (?e=établissement&mois=AAAA-MM) : récapitulatif + une page par salarié. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "team.view")) return new Response("Accès refusé", { status: 403 });
  const q = new URL(req.url).searchParams;
  const est = q.get("e") ?? "", month = q.get("mois") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(est) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return new Response("Paramètres invalides", { status: 400 });
  try {
    const pdf = await monthPlanningPdf(s.ctx, est, month);
    const disposition = q.get("telecharger") ? "attachment" : "inline";
    await logGeneratedDownload(s.ctx, { permission: "team.view", source: "generated_report", fileName: pdf.fileName, disposition, bytes: pdf.bytes, ip: requestIp(req) });
    return new Response(Buffer.from(pdf.bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `${disposition}; filename="${pdf.fileName}"`, "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    throw e;
  }
}
