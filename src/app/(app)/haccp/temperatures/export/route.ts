import { DomainError } from "@/lib/errors";
import { routeSession } from "@/lib/auth/session";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";
import { hasPermission } from "@/lib/auth/permissions";
import { listReadings } from "@/lib/services/haccp/haccp-temperatures";
import { equipmentKindLabel } from "@/lib/haccp/rules";
import { resolveEstablishmentScope } from "@/lib/services/core/scope";
import { listEstablishments } from "@/lib/services/account/structure";
import { serviceDay } from "@/lib/haccp/service-time";
import { parseScope, todayParis } from "@/lib/web/scope";
import { csvCell as cell, csvNum as num, EXPORT_MAX_ROWS, exportCutLine, fileScope } from "@/lib/web/csv";
import { fmtDateTime } from "@/lib/format/date-heure";
import { souffleur } from "@/lib/web/souffleur";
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
    { today: serviceDay(new Date()), trenteJours: true },
  );
  let rows;
  try {
    const ids = ests.length ? await resolveEstablishmentScope(s.ctx, scope.selection) : [];
    rows = await listReadings(s.ctx, ids, scope.period, {
      equipmentId: sp.eq || null,
      nonConformOnly: sp.nc === "1",
      limit: EXPORT_MAX_ROWS,
    });
  } catch (e) {
    // Un refus attendu seulement : une panne de base remonte au lieu de passer pour un manque de droits.
    if (!(e instanceof DomainError)) throw e;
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
  const lines: string[] = [];
  const souffler = souffleur();
  for (const { reading: r, equipmentName, equipmentKind, establishmentName, by } of rows) {
    await souffler();
    lines.push(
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
  }
  const body = "﻿" + [head.join(";"), ...lines, ...exportCutLine(rows.length)].join("\r\n");
  const lieu = fileScope(
    scope.selection,
    ests.map((e) => e.e),
  );
  const fileName = `altair-releves-temperature-${lieu}-${scope.period.from}-${scope.period.to}-${todayParis()}.csv`;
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
