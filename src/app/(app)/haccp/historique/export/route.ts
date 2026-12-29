import { DomainError } from "@/lib/errors";
import { routeSession } from "@/lib/auth/session";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";
import { hasPermission } from "@/lib/auth/permissions";
import {
  filtreNonConformes,
  HISTORY_MODULES,
  haccpHistoryExport,
  isHistoryModule,
} from "@/lib/services/haccp/haccp-history";
import { resolveEstablishmentScope } from "@/lib/services/core/scope";
import { listEstablishments } from "@/lib/services/account/structure";
import { serviceDay } from "@/lib/haccp/service-time";
import { parseScope, todayParis } from "@/lib/web/scope";
import { csvCell as cell, EXPORT_MAX_ROWS, exportCutLine, fileScope } from "@/lib/web/csv";
import { fmtDateTime } from "@/lib/format/date-heure";

/** Export Excel (CSV « ; », UTF-8 avec BOM, ouvert directement par Excel) de l'historique d'un module HACCP. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "haccp.view")) return new Response("Accès refusé", { status: 403 });
  const sp = Object.fromEntries(new URL(req.url).searchParams);
  if (!isHistoryModule(sp.m ?? "")) return new Response("Module inconnu", { status: 400 });
  const m = sp.m as (typeof HISTORY_MODULES)[number]["code"];
  const nc = sp.nc === "1" && filtreNonConformes(m);
  const ests = await listEstablishments(s.ctx);
  const scope = parseScope(
    sp,
    ests.map((e) => e.e.id),
    { today: serviceDay(new Date()), trenteJours: true },
  );
  let rows, cut;
  try {
    const ids = ests.length ? await resolveEstablishmentScope(s.ctx, scope.selection) : [];
    ({ rows, cut } = await haccpHistoryExport(
      s.ctx,
      ids,
      m,
      scope.period,
      (sp.q ?? "").slice(0, 80) || null,
      undefined,
      undefined,
      nc,
    ));
  } catch (e) {
    // Un refus attendu seulement : une panne de base remonte au lieu de passer pour un manque de droits.
    if (!(e instanceof DomainError)) throw e;
    return new Response("Accès refusé", { status: 403 });
  }
  const head = [
    "Date et heure",
    "Établissement",
    "Élément",
    "Détail",
    "Valeur",
    "Conforme",
    "Problème constaté",
    "Action corrective",
    "Commentaire",
    "Fait par",
    "Annulé le",
    "Motif d'annulation",
    "Origine",
    "Saisie différée",
  ];
  const lines = rows.map((r) =>
    [
      r.hasTime === false ? fmtDateTime(r.at).slice(0, 10) : fmtDateTime(r.at),
      cell(r.establishmentName),
      cell(r.item),
      cell(r.shownDetail ?? r.detail),
      cell(r.value),
      r.conform === null ? "" : r.conform ? "oui" : "non",
      cell(r.problem ?? null),
      cell(r.action),
      cell(r.comment),
      cell(r.by),
      r.cancelledAt ? fmtDateTime(r.cancelledAt) : "",
      cell(r.cancelReason),
      r.imported ? "Importé d'un autre logiciel" : "Saisi dans ALTAIR",
      cell(r.late ?? null),
    ].join(";"),
  );
  const body = "﻿" + [head.join(";"), ...lines, ...exportCutLine(cut ? EXPORT_MAX_ROWS : rows.length)].join("\r\n");
  const lieu = fileScope(
    scope.selection,
    ests.map((e) => e.e),
  );
  const fileName = `altair-haccp-${m}${nc ? "-non-conformes" : ""}-${lieu}-${scope.period.from}-${scope.period.to}-${todayParis()}.csv`;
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
