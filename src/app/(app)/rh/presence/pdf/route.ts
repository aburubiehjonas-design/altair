import { routeSession } from "@/lib/auth/session";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import { isPresenceView, presenceSheetPdf } from "@/lib/services/team/presence-sheet";
import { isCalendarDay } from "@/lib/format/date-heure";

/** Feuille de présence en PDF (?e=établissement&vue=mois|semaine|jour&d=AAAA-MM-JJ), v0.333. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "team.view")) return new Response("Accès refusé", { status: 403 });
  const q = new URL(req.url).searchParams;
  const est = q.get("e") ?? "",
    view = q.get("vue") ?? "mois",
    d = q.get("d") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(est) || !isPresenceView(view) || !isCalendarDay(d))
    return new Response("Paramètres invalides", { status: 400 });
  try {
    const file = await presenceSheetPdf(s.ctx, est, view, d);
    const disposition = q.get("telecharger") ? "attachment" : "inline";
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
        "Content-Type": "application/pdf",
        "Content-Disposition": `${disposition}; filename="${file.fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    throw e;
  }
}
