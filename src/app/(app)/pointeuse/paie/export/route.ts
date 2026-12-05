import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { payrollMonth } from "@/lib/services/payroll";
import { payrollCsv, payrollPdf, payrollXlsx } from "@/lib/team/payroll-export";
import { logGeneratedDownload } from "@/lib/services/file-downloads";
import { requireEstablishment } from "@/lib/services/scope";
import { requestIp } from "@/lib/web/request-ip";

/** Document de fin de mois pour la comptabilité (V2 §5) : CSV (par défaut), Excel (f=xlsx) ou PDF (f=pdf). */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "clock.manage")) return new Response("Accès refusé", { status: 403 });
  const sp = new URL(req.url).searchParams;
  const est = sp.get("e") ?? "", month = sp.get("m") ?? "", format = sp.get("f") ?? "csv";
  if (!["csv", "xlsx", "pdf"].includes(format)) return new Response("Format inconnu", { status: 400 });
  let p: Awaited<ReturnType<typeof payrollMonth>>;
  let estName: string;
  try { p = await payrollMonth(s.ctx, est, month); estName = (await requireEstablishment(s.ctx, est)).name; } catch { return new Response("Accès refusé ou mois invalide", { status: 403 }); }
  const fileName = `altair-paie-${month}.${format}`;
  const body: string | Uint8Array = format === "csv" ? payrollCsv(p) : format === "xlsx" ? payrollXlsx(p)
    : await payrollPdf(p, { establishment: estName, generatedBy: s.user?.displayName ?? "ALTAIR", generatedAt: new Date() });
  const type = format === "csv" ? "text/csv; charset=utf-8" : format === "xlsx" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "application/pdf";
  // Journal des fichiers générés (ADR-110) : inscrit avant de remettre le fichier ; un échec d'inscription = erreur 500.
  await logGeneratedDownload(s.ctx, { permission: "clock.manage", source: "data_export", fileName, disposition: "attachment", bytes: body, ip: requestIp(req) });
  return new Response(body as BodyInit, { headers: { "Content-Type": type, "Content-Disposition": `attachment; filename="${fileName}"`, "Cache-Control": "no-store" } });
}
