import { DomainError } from "@/lib/errors";
import { routeSession } from "@/lib/auth/session";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";
import { hasPermission } from "@/lib/auth/permissions";
import { decisionLabel } from "@/lib/services/haccp/haccp-livraisons";
import {
  listReceptionControls,
  receptionLinesFor,
  receptionPhotosFor,
} from "@/lib/services/haccp/haccp-livraisons-lecture";
import { receptionCategoryLabel, receptionGoodsLabel } from "@/lib/haccp/rules";
import { fmtDateTime } from "@/lib/format/date-heure";
import { resolveEstablishmentScope } from "@/lib/services/core/scope";
import { listEstablishments } from "@/lib/services/account/structure";
import { serviceDay } from "@/lib/haccp/service-time";
import { parseScope, todayParis } from "@/lib/web/scope";
import { csvCell as cell, csvNum as num, EXPORT_MAX_ROWS, exportCutLine, fileScope } from "@/lib/web/csv";

/** Export CSV : une ligne par température relevée (une seule pour une réception sans température), avec les informations de la livraison. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "haccp.view")) return new Response("Accès refusé", { status: 403 });
  const sp = Object.fromEntries(new URL(req.url).searchParams);
  const ests = await listEstablishments(s.ctx);
  const scope = parseScope(
    sp,
    ests.map((e) => e.e.id),
    { today: serviceDay(new Date()), trenteJours: true },
  );
  const head = [
    "Date et heure",
    "Établissement",
    "Fournisseur",
    "Bon de livraison",
    "Photo du BL",
    "Catégories livrées",
    "État déclaré",
    "Problème constaté",
    "T° camion (°C)",
    "Camion propre",
    "Contrôle",
    "Catégorie",
    "Température (°C)",
    "Maximum (°C)",
    "DLC",
    "Lot",
    "Emballage",
    "Étiquetage",
    "Produit conforme",
    "Note du produit",
    "Décision",
    "Action corrective",
    "Commentaire",
    "Fait par",
    "Annulé ou corrigé le",
    "Motif",
    "Remplace un contrôle annulé",
  ];
  const out: string[] = [];
  try {
    const ids = ests.length ? await resolveEstablishmentScope(s.ctx, scope.selection) : [];
    const rows = await receptionLinesFor(
      await listReceptionControls(s.ctx, ids, scope.period, undefined, EXPORT_MAX_ROWS),
    );
    const photos = await receptionPhotosFor(rows);
    for (const { control: c, lines, by, establishmentName } of rows) {
      const hasPhoto = photos.has(c.id);
      // Une réception sans température (produits secs) garde sa ligne dans l'export.
      for (const l of lines.length ? lines : [null])
        out.push(
          [
            fmtDateTime(c.receivedAt),
            cell(establishmentName),
            cell(c.supplierName),
            cell(c.deliveryNote),
            hasPhoto ? "oui" : "non",
            cell(c.goods.map(receptionGoodsLabel).join(", ")),
            c.declaredConform === null ? "" : c.declaredConform ? "conforme" : "non conforme",
            cell(c.problem),
            num(c.truckTemperature),
            c.vehicleClean === null ? "" : c.vehicleClean ? "oui" : "non",
            ...(l
              ? [
                  cell(l.label),
                  cell(receptionCategoryLabel(l.category)),
                  num(l.temperature),
                  num(l.tempMax),
                  l.dlc ? l.dlc.split("-").reverse().join("/") : "",
                  cell(l.lotNumber),
                  l.packagingOk ? "ok" : "abîmé",
                  l.labelOk ? "ok" : "absent",
                  l.conform ? "oui" : "non",
                  cell(l.note),
                ]
              : ["", "", "", "", "", "", "", "", c.conform ? "oui" : "non", ""]),
            cell(decisionLabel(c.decision)),
            cell(c.correctiveAction),
            cell(c.comment),
            cell(by),
            c.cancelledAt ? fmtDateTime(c.cancelledAt) : "",
            cell(c.cancelReason),
            // Un identifiant interne ne menait à aucune ligne du fichier (C01-372).
            c.replacesId ? "oui" : "",
          ].join(";"),
        );
    }
    out.push(...exportCutLine(rows.length));
  } catch (e) {
    // Un refus attendu seulement : une panne de base remonte au lieu de passer pour un manque de droits.
    if (!(e instanceof DomainError)) throw e;
    return new Response("Accès refusé", { status: 403 });
  }
  const body = "﻿" + [head.join(";"), ...out].join("\r\n");
  const lieu = fileScope(
    scope.selection,
    ests.map((e) => e.e),
  );
  const fileName = `altair-controles-reception-${lieu}-${scope.period.from}-${scope.period.to}-${todayParis()}.csv`;
  // Journal des fichiers générés (TRA-005) : inscrit avant de remettre le fichier.
  await logGeneratedDownload(s.ctx, {
    permission: "haccp.view",
    source: "data_export",
    fileName,
    disposition: "attachment",
    bytes: body,
    ip: requestIp(req),
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
    },
  });
}
