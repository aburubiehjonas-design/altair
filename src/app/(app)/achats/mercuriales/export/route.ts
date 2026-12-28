import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { listAllOffers } from "@/lib/services/purchasing/supplier-offers-lecture";
import { buildMercurialeExport, parseExportRequest, renderExportPdf } from "@/lib/purchasing/mercuriale-export";
import { xlsxDoc } from "@/lib/reports/xlsx";
import { csvTable } from "@/lib/web/csv";
import { requestIp } from "@/lib/web/request-ip";
import { todayParis } from "@/lib/web/scope";

const TYPES = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv; charset=utf-8",
  pdf: "application/pdf",
} as const;

/**
 * Export des mercuriales (v0.351) : ?quoi=tout|fournisseur|famille &fournisseur= &famille= &detail=references|produits
 * &format=xlsx|csv|pdf &q=. Seules les offres du compte connecté (filtre organisation dans `listAllOffers`).
 */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "purchases.view")) return new Response("Accès refusé", { status: 403 });
  const r = parseExportRequest(new URL(req.url).searchParams);
  if (!r) return new Response("Paramètres invalides", { status: 400 });
  try {
    const offers = await listAllOffers(
      s.ctx,
      undefined,
      r.scope === "fournisseur" ? (r.supplierId ?? undefined) : undefined,
    );
    const table = buildMercurialeExport(offers, r, { today: todayParis(), establishment: s.org?.name ?? "ALTAIR" });
    if (!table) return new Response("Fournisseur introuvable", { status: 404 });
    const bytes =
      r.format === "pdf"
        ? await renderExportPdf(table)
        : r.format === "csv"
          ? csvTable(table.head, table.rows)
          : await xlsxDoc(r.detail === "produits" ? "Produits" : "Mercuriale", table.head, table.rows, {
              moneyColumns: table.money,
            });
    const fileName = `altair-${table.fileBase}.${r.format}`;
    await logGeneratedDownload(s.ctx, {
      permission: "purchases.view",
      source: "data_export",
      fileName,
      disposition: "attachment",
      bytes,
      ip: requestIp(req),
    });
    return new Response(typeof bytes === "string" ? bytes : Buffer.from(bytes), {
      headers: {
        "Content-Type": TYPES[r.format],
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
