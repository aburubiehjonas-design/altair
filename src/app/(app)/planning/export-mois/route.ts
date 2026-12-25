import { routeSession } from "@/lib/auth/session";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import { monthPlanningPdf, monthPlanningXlsx } from "@/lib/services/team/planning-export-mois";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/**
 * Planning du mois pour la comptable (?e=établissement&mois=AAAA-MM) : tableau unique, en PDF, ou en Excel avec
 * `format=xlsx` (même présentation). Aussi proposé depuis « Préparation de la paie ».
 */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "team.view")) return new Response("Accès refusé", { status: 403 });
  const q = new URL(req.url).searchParams;
  const est = q.get("e") ?? "",
    month = q.get("mois") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(est) || !/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(month))
    return new Response("Paramètres invalides", { status: 400 });
  const excel = q.get("format") === "xlsx";
  try {
    const file = excel ? await monthPlanningXlsx(s.ctx, est, month) : await monthPlanningPdf(s.ctx, est, month);
    const disposition = excel || q.get("telecharger") ? "attachment" : "inline";
    await logGeneratedDownload(s.ctx, {
      permission: "team.view",
      source: "generated_report",
      fileName: file.fileName,
      disposition,
      bytes: file.bytes,
      ip: requestIp(req),
    });
    return new Response(Buffer.from(file.bytes), {
      headers: {
        "Content-Type": excel ? XLSX : "application/pdf",
        "Content-Disposition": `${disposition}; filename="${file.fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    throw e;
  }
}
