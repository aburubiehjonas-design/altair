import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { leaveCounters, type ContractFilter } from "@/lib/services/team/leave";
import { listEstablishments } from "@/lib/services/account/structure";
import { resolveEstablishmentScope } from "@/lib/services/core/scope";
import { parseScope, todayParis } from "@/lib/web/scope";
import { csvCell, csvNum } from "@/lib/web/csv";
import { contractKindLabel } from "@/lib/team/hr";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";

/** Export CSV des compteurs de congés (une ligne par salarié), mêmes filtres que l'écran. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "team.view")) return new Response("Accès refusé", { status: 403 });
  const sp = Object.fromEntries(new URL(req.url).searchParams);
  const ests = (await listEstablishments(s.ctx)).map((r) => r.e.id);
  const { selection } = parseScope(sp, ests);
  const establishmentIds = ests.length ? await resolveEstablishmentScope(s.ctx, selection) : [];
  const filter: ContractFilter = sp.c === "sortis" || sp.c === "tous" ? sp.c : "en_cours";
  const today = todayParis();
  const rows = await leaveCounters(s.ctx, { establishmentIds, filter, search: (sp.q ?? "").slice(0, 80), today });
  const head = [
    "Collaborateur",
    "Établissement",
    "Équipe",
    "Contrat",
    "Unité",
    "Acquis N-1",
    "Pris N-1",
    "Solde N-1",
    "Acquis N",
    "Pris N",
    "Solde N",
    "Solde total",
    "CP posés à venir",
    "Solde prévisionnel",
    "Repos compensateur (heures)",
  ];
  const n = (v: string) => csvNum(v);
  const lines = rows.map((r) =>
    [
      csvCell(r.employee.name),
      csvCell(r.employee.establishment),
      csvCell(r.employee.team),
      csvCell(r.contractKind ? contractKindLabel(r.contractKind) : ""),
      csvCell(r.cp.eligible ? r.settings.cpUnit : "non concerné"),
      ...(r.cp.eligible
        ? [
            n(r.cp.acquiredPrev),
            n(r.cp.takenPrev),
            n(r.cp.balancePrev),
            n(r.cp.acquiredCur),
            n(r.cp.takenCur),
            n(r.cp.balanceCur),
            n(r.cp.total),
            n(r.cp.upcoming),
            n(r.cp.projected),
          ]
        : Array(9).fill("")),
      r.rc.enabled || r.rc.adjustmentsMin || r.rc.takenMin ? csvNum((r.rc.balanceMin / 60).toFixed(2)) : "",
    ].join(";"),
  );
  const body =
    "﻿" +
    [
      head.map(csvCell).join(";"),
      ...lines,
      "",
      csvCell(
        `Compteurs au ${today.split("-").reverse().join("/")}. Calcul automatique ALTAIR, à valider par un professionnel ; le bulletin de paie fait foi.`,
      ),
    ].join("\r\n");
  const fileName = `altair-conges-${today}.csv`;
  await logGeneratedDownload(s.ctx, {
    permission: "team.view",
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
