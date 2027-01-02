import { routeSession } from "@/lib/auth/session";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import { publishedPlanningPdf, weekPlanningPdf, weekPlanningXlsx } from "@/lib/services/team/planning-impression";
import { isCalendarDay } from "@/lib/format/date-heure";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Planning de la semaine en PDF (A4 paysage) ou en Excel (?format=xlsx), toutes équipes ou une seule (?equipe=) ; ?publie=1 : le PDF archivé à la dernière publication. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "team.view")) return new Response("Accès refusé", { status: 403 });
  const q = new URL(req.url).searchParams;
  const est = q.get("e") ?? "",
    week = q.get("semaine") ?? "",
    team = q.get("equipe") || null;
  if (!/^[0-9a-f-]{36}$/i.test(est) || !isCalendarDay(week))
    return new Response("Paramètres invalides", { status: 400 });
  const excel = q.get("format") === "xlsx";
  const disposition = excel || q.get("telecharger") ? "attachment" : "inline";
  try {
    const pdf = excel
      ? await weekPlanningXlsx(s.ctx, est, week, { team })
      : q.get("publie")
        ? await publishedPlanningPdf(s.ctx, est, week)
        : await weekPlanningPdf(s.ctx, est, week, { team });
    if (!pdf) return new Response("Aucune version publiée pour cette semaine", { status: 404 });
    await logGeneratedDownload(s.ctx, {
      permission: "team.view",
      source: "generated_report",
      fileName: pdf.fileName,
      disposition,
      bytes: pdf.bytes,
      ip: requestIp(req),
    });
    return new Response(Buffer.from(pdf.bytes), {
      headers: {
        "Content-Type": excel ? XLSX : "application/pdf",
        "Content-Disposition": `${disposition}; filename="${pdf.fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    throw e;
  }
}
