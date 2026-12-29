import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import { isProfitGranularity } from "@/lib/finance";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { buildMoneyExport, MONEY_EXPORT_FORMATS, type MoneyExportFormat } from "@/lib/services/finance/money-export";
import { lateSalesNotice, lateStartsNotice, salesHolesNotice, silentRestaurantsNotice } from "@/lib/home/late-sales";
import { salesArrivals, salesStarts } from "@/lib/services/finance/forecast";
import { myMoney } from "@/lib/services/team/my-money";
import { renderExportPdf } from "@/lib/purchasing/mercuriale-export";
import { xlsxDoc } from "@/lib/reports/xlsx";
import { requestIp } from "@/lib/web/request-ip";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../../scope-data";

const TYPES: Record<MoneyExportFormat, string> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pdf: "application/pdf",
};

/** « Mon argent » en Excel ou en PDF : mêmes établissements, mêmes dates et même maille que la page (?format=xlsx|pdf). */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "finance.view") || !hasPermission(s.ctx, "sales.view"))
    return new Response("Accès refusé", { status: 403 });
  const q = new URL(req.url).searchParams;
  const format = MONEY_EXPORT_FORMATS.find((f) => f === (q.get("format") ?? "xlsx"));
  if (!format) return new Response("Paramètres invalides", { status: 400 });
  const maille = q.get("maille") ?? undefined;
  const granularity = isProfitGranularity(maille) ? maille : "day";
  try {
    const scope = await loadScope(s.ctx, Object.fromEntries(q), { closedDays: true });
    if (scope.error) return new Response(scope.error, { status: 400 });
    const data = await myMoney(s.ctx, scope.establishmentIds, scope.period, { granularity, hourDate: q.get("jour") });
    const arrivals = await salesArrivals(s.ctx, scope.establishmentIds, scope.period, todayParis());
    const names = new Map(
      scope.establishments.filter((e) => scope.establishmentIds.includes(e.id)).map((e) => [e.id, e.name]),
    );
    const late = lateSalesNotice(arrivals.late, names);
    const holes = salesHolesNotice(arrivals.holes, names);
    const silent = silentRestaurantsNotice(arrivals.silent, names);
    const y1 = data.years[1];
    const started =
      y1 && !y1.withBooks ? lateStartsNotice(await salesStarts(s.ctx, scope.establishmentIds, y1.period), names) : null;
    const table = buildMoneyExport(data, {
      startNote: started,
      salesNote:
        [late && `Ventes pas toutes reçues : ${late}`, holes && `Aucune vente ${holes}`, silent]
          .filter(Boolean)
          .join(" ") || null,
      scopeName: scope.establishments.find((e) => e.id === scope.selection)?.name ?? "Tous les établissements",
      today: todayParis(),
      granularity,
      // Le PDF écrit l'alerte sous le tableau ; dans Excel, elle suit le total.
      withNote: format === "xlsx",
    });
    if (!table) return new Response(data.breakdownError ?? "Période invalide", { status: 400 });
    const bytes =
      format === "pdf"
        ? await renderExportPdf(table)
        : await xlsxDoc("Mon argent", table.head, table.rows, { moneyColumns: table.money, tail: table.tail });
    const fileName = `altair-${table.fileBase}.${format}`;
    await logGeneratedDownload(s.ctx, {
      permission: "finance.view",
      source: "data_export",
      fileName,
      disposition: "attachment",
      bytes,
      ip: requestIp(req),
    });
    return new Response(Buffer.from(bytes), {
      headers: {
        "Content-Type": TYPES[format],
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    throw e;
  }
}
