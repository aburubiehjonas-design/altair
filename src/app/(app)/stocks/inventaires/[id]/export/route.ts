import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/errors";
import { inventoryExport } from "@/lib/purchasing/inventory-export";
import { renderExportPdf } from "@/lib/purchasing/mercuriale-export";
import { xlsxDoc } from "@/lib/reports/xlsx";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { getInventory } from "@/lib/services/purchasing/stock";
import { requestIp } from "@/lib/web/request-ip";

const TYPES = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pdf: "application/pdf",
} as const;

/** Inventaire validé en Excel ou en PDF (?format=xlsx|pdf). Un brouillon n'a ni coûts figés ni total : il ne sort pas. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "stock.view")) return new Response("Accès refusé", { status: 403 });
  const format = new URL(req.url).searchParams.get("format") === "pdf" ? "pdf" : "xlsx";
  let data;
  try {
    data = await getInventory(s.ctx, (await params).id);
  } catch (e) {
    if (!(e instanceof DomainError)) throw e;
    return new Response("Accès refusé", { status: 403 });
  }
  if (!data) return new Response("Inventaire introuvable", { status: 404 });
  if (data.inv.status !== "validated")
    return new Response("Inventaire pas encore validé : validez-le, puis téléchargez-le.", { status: 409 });
  const table = inventoryExport(
    data.inv,
    data.establishmentName,
    data.lines.map(({ line, ...item }) => ({
      ...item,
      quantity: line.quantity,
      unitCost: line.unitCost,
      value: line.value,
    })),
    { withNote: format === "xlsx" },
  );
  const bytes =
    format === "pdf"
      ? await renderExportPdf(table)
      : await xlsxDoc("Inventaire", table.head, table.rows, { moneyColumns: table.money, tail: table.tail });
  const fileName = `altair-${table.fileBase}.${format}`;
  await logGeneratedDownload(s.ctx, {
    permission: "stock.view",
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
}
