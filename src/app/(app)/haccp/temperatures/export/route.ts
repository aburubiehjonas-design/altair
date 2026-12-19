import { routeSession } from "@/lib/auth/session";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";
import { hasPermission } from "@/lib/auth/permissions";
import { listReadings } from "@/lib/services/haccp/haccp";
import { equipmentKindLabel } from "@/lib/haccp/rules";
import { resolveEstablishmentScope } from "@/lib/services/core/scope";
import { listEstablishments } from "@/lib/services/account/structure";
import { parseScope, todayParis } from "@/lib/web/scope";
import { csvCell as cell, csvNum as num } from "@/lib/web/csv";
import { fmtDateTime } from "@/lib/format/date-heure";
import { lateEntryText } from "@/lib/haccp/offline-time";

export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "haccp.view")) return new Response("Accès refusé", { status: 403 });
  const sp = Object.fromEntries(new URL(req.url).searchParams);
  const ests = await listEstablishments(s.ctx);
  const scope = parseScope(
    sp,
    ests.map((e) => e.e.id),
  );
  let rows;
  try {
    const ids = ests.length ? await resolveEstablishmentScope(s.ctx, scope.selection) : [];
    rows = await listReadings(s.ctx, ids, scope.period, { equipmentId: sp.eq || null, nonConformOnly: sp.nc === "1" });
  } catch {
    return new Response("Accès refusé", { status: 403 });
  }
  const head = [
    "Date et heure",
    "Établissement",
    "Équipement",
    "Type",
    "Température (°C)",
    "Minimum (°C)",
    "Maximum (°C)",
    "Conforme",
    "Action corrective",
    "Commentaire",
    "Fait par",
    "Annulé le",
    "Motif d'annulation",
    "Reçu le",
    "Saisi en retard",
  ];
  const lines = rows.map(({ reading: r, equipmentName, equipmentKind, establishmentName, by }) =>
    [
      fmtDateTime(r.readAt),
      cell(establishmentName),
      cell(equipmentName),
      cell(equipmentKindLabel(equipmentKind)),
      num(r.temperature),
      num(r.tempMin),
      num(r.tempMax),
      r.conform ? "oui" : "non",
      cell(r.correctiveAction),
      cell(r.comment),
      cell(by),
      r.cancelledAt ? fmtDateTime(r.cancelledAt) : "",
      cell(r.cancelReason),
      fmtDateTime(r.createdAt),
      cell(lateEntryText(r.readAt, r.createdAt)),
    ].join(";"),
  );
  const body = "﻿" + [head.join(";"), ...lines].join("\r\n");
  const fileName = `altair-releves-temperature-${scope.period.from}-${scope.period.to}-${todayParis()}.csv`;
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
