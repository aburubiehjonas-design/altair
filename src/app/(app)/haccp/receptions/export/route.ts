import { routeSession } from "@/lib/auth/session";
import { logGeneratedDownload } from "@/lib/services/file-downloads";
import { requestIp } from "@/lib/web/request-ip";
import { hasPermission } from "@/lib/auth/permissions";
import { decisionLabel, getReceptionControl, listReceptionControls } from "@/lib/services/haccp";
import { receptionCategoryLabel } from "@/lib/haccp/rules";
import { fmtDateTime } from "@/lib/haccp/format";
import { resolveEstablishmentScope } from "@/lib/services/scope";
import { listEstablishments } from "@/lib/services/structure";
import { parseScope, todayParis } from "@/lib/web/scope";
import { csvCell as cell, csvNum as num } from "@/lib/web/csv";

/** Export CSV : une ligne par produit contrôlé, avec les informations de la livraison. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "haccp.view") || !hasPermission(s.ctx, "haccp.export")) return new Response("Accès refusé", { status: 403 });
  const sp = Object.fromEntries(new URL(req.url).searchParams);
  const ests = await listEstablishments(s.ctx);
  const scope = parseScope(sp, ests.map((e) => e.e.id));
  const head = ["Date et heure", "Établissement", "Fournisseur", "Bon de livraison", "T° camion (°C)", "Camion propre", "Produit", "Catégorie", "Température (°C)", "Maximum (°C)", "DLC", "Lot", "Emballage", "Étiquetage", "Produit conforme", "Décision", "Action corrective", "Commentaire", "Fait par", "Annulé le", "Motif d'annulation"];
  const out: string[] = [];
  try {
    const ids = ests.length ? await resolveEstablishmentScope(s.ctx, scope.selection) : [];
    for (const row of await listReceptionControls(s.ctx, ids, scope.period)) {
      const { control: c, lines, by, establishmentName } = await getReceptionControl(s.ctx, row.control.id);
      for (const l of lines) out.push([
        fmtDateTime(c.receivedAt), cell(establishmentName), cell(c.supplierName), cell(c.deliveryNote), num(c.truckTemperature), c.vehicleClean === null ? "" : c.vehicleClean ? "oui" : "non",
        cell(l.label), cell(receptionCategoryLabel(l.category)), num(l.temperature), num(l.tempMax), l.dlc ?? "", cell(l.lotNumber), l.packagingOk ? "ok" : "abîmé", l.labelOk ? "ok" : "absent",
        l.conform ? "oui" : "non", cell(decisionLabel(c.decision)), cell(c.correctiveAction), cell(c.comment), cell(by), c.cancelledAt ? fmtDateTime(c.cancelledAt) : "", cell(c.cancelReason),
      ].join(";"));
    }
  } catch { return new Response("Accès refusé", { status: 403 }); }
  const body = "﻿" + [head.join(";"), ...out].join("\r\n");
  const fileName = `altair-controles-reception-${scope.period.from}-${scope.period.to}-${todayParis()}.csv`;
  // Journal des fichiers générés (TRA-005) : inscrit avant de remettre le fichier.
  await logGeneratedDownload(s.ctx, { permission: "haccp.view", source: "data_export", fileName, disposition: "attachment", bytes: body, ip: requestIp(req) });
  return new Response(body, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${fileName}"`, "Cache-Control": "no-store" } });
}
