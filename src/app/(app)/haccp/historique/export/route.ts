import { routeSession } from "@/lib/auth/session";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";
import { hasPermission } from "@/lib/auth/permissions";
import { HISTORY_MODULES, haccpHistory, isHistoryModule } from "@/lib/services/haccp/haccp-history";
import { resolveEstablishmentScope } from "@/lib/services/core/scope";
import { listEstablishments } from "@/lib/services/account/structure";
import { parseScope, todayParis } from "@/lib/web/scope";
import { csvCell as cell } from "@/lib/web/csv";
import { fmtDateTime } from "@/lib/format/date-heure";

/** Export Excel (CSV « ; », UTF-8 avec BOM, ouvert directement par Excel) de l'historique d'un module HACCP. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "haccp.view")) return new Response("Accès refusé", { status: 403 });
  const sp = Object.fromEntries(new URL(req.url).searchParams);
  if (!isHistoryModule(sp.m ?? "")) return new Response("Module inconnu", { status: 400 });
  const m = sp.m as (typeof HISTORY_MODULES)[number]["code"];
  const ests = await listEstablishments(s.ctx);
  const scope = parseScope(
    sp,
    ests.map((e) => e.e.id),
  );
  let rows;
  try {
    const ids = ests.length ? await resolveEstablishmentScope(s.ctx, scope.selection) : [];
    rows = await haccpHistory(s.ctx, ids, m, scope.period, (sp.q ?? "").slice(0, 80) || null);
  } catch {
    return new Response("Accès refusé", { status: 403 });
  }
  const head = [
    "Date et heure",
    "Établissement",
    "Élément",
    "Détail",
    "Valeur",
    "Conforme",
    "Action corrective",
    "Commentaire",
    "Fait par",
    "Annulé le",
    "Motif d'annulation",
    "Origine",
  ];
  const lines = rows.map((r) =>
    [
      r.hasTime === false ? fmtDateTime(r.at).slice(0, 10) : fmtDateTime(r.at),
      cell(r.establishmentName),
      cell(r.item),
      cell(r.detail),
      cell(r.value),
      r.conform === null ? "" : r.conform ? "oui" : "non",
      cell(r.action),
      cell(r.comment),
      cell(r.by),
      r.cancelledAt ? fmtDateTime(r.cancelledAt) : "",
      cell(r.cancelReason),
      r.imported ? "Importé d'un autre logiciel" : "Saisi dans ALTAIR",
    ].join(";"),
  );
  const body = "﻿" + [head.join(";"), ...lines].join("\r\n");
  const fileName = `altair-haccp-${m}-${scope.period.from}-${scope.period.to}-${todayParis()}.csv`;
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
