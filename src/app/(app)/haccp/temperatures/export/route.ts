import { currentSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listReadings } from "@/lib/services/haccp";
import { equipmentKindLabel } from "@/lib/haccp/rules";
import { resolveEstablishmentScope } from "@/lib/services/scope";
import { listEstablishments } from "@/lib/services/structure";
import { parseScope, todayParis } from "@/lib/web/scope";
import { csvCell as cell, csvNum as num } from "@/lib/web/csv";
import { fmtDateTime } from "@/lib/haccp/format";

export async function GET(req: Request) {
  const s = await currentSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx.role, "haccp.view")) return new Response("Accès refusé", { status: 403 });
  const sp = Object.fromEntries(new URL(req.url).searchParams);
  const ests = await listEstablishments(s.ctx);
  const scope = parseScope(sp, ests.map((e) => e.e.id));
  let rows;
  try {
    const ids = ests.length ? await resolveEstablishmentScope(s.ctx, scope.selection) : [];
    rows = await listReadings(s.ctx, ids, scope.period, { equipmentId: sp.eq || null, nonConformOnly: sp.nc === "1" });
  } catch { return new Response("Accès refusé", { status: 403 }); }
  const head = ["Date et heure", "Établissement", "Équipement", "Type", "Température (°C)", "Minimum (°C)", "Maximum (°C)", "Conforme", "Action corrective", "Commentaire", "Fait par", "Annulé le", "Motif d'annulation"];
  const lines = rows.map(({ reading: r, equipmentName, equipmentKind, establishmentName, by }) => [
    fmtDateTime(r.readAt), cell(establishmentName), cell(equipmentName), cell(equipmentKindLabel(equipmentKind)), num(r.temperature), num(r.tempMin), num(r.tempMax),
    r.conform ? "oui" : "non", cell(r.correctiveAction), cell(r.comment), cell(by), r.cancelledAt ? fmtDateTime(r.cancelledAt) : "", cell(r.cancelReason),
  ].join(";"));
  const body = "﻿" + [head.join(";"), ...lines].join("\r\n");
  return new Response(body, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="altair-releves-temperature-${scope.period.from}-${scope.period.to}-${todayParis()}.csv"`, "Cache-Control": "no-store" } });
}
