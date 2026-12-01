import { currentSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { HISTORY_MODULES, haccpHistory, isHistoryModule } from "@/lib/services/haccp-history";
import { resolveEstablishmentScope } from "@/lib/services/scope";
import { listEstablishments } from "@/lib/services/structure";
import { parseScope, todayParis } from "@/lib/web/scope";
import { csvCell as cell } from "@/lib/web/csv";
import { fmtDateTime } from "@/lib/haccp/format";

/** Export Excel (CSV « ; », UTF-8 avec BOM, ouvert directement par Excel) de l'historique d'un module HACCP. */
export async function GET(req: Request) {
  const s = await currentSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "haccp.view")) return new Response("Accès refusé", { status: 403 });
  const sp = Object.fromEntries(new URL(req.url).searchParams);
  if (!isHistoryModule(sp.m ?? "")) return new Response("Module inconnu", { status: 400 });
  const m = sp.m as (typeof HISTORY_MODULES)[number]["code"];
  const ests = await listEstablishments(s.ctx);
  const scope = parseScope(sp, ests.map((e) => e.e.id));
  let rows;
  try {
    const ids = ests.length ? await resolveEstablishmentScope(s.ctx, scope.selection) : [];
    rows = await haccpHistory(s.ctx, ids, m, scope.period, (sp.q ?? "").slice(0, 80) || null);
  } catch { return new Response("Accès refusé", { status: 403 }); }
  const head = ["Date et heure", "Établissement", "Élément", "Détail", "Valeur", "Conforme", "Action corrective", "Commentaire", "Fait par", "Annulé le", "Motif d'annulation"];
  const lines = rows.map((r) => [
    fmtDateTime(r.at), cell(r.establishmentName), cell(r.item), cell(r.detail), cell(r.value), r.conform === null ? "" : r.conform ? "oui" : "non",
    cell(r.action), cell(r.comment), cell(r.by), r.cancelledAt ? fmtDateTime(r.cancelledAt) : "", cell(r.cancelReason),
  ].join(";"));
  const body = "﻿" + [head.join(";"), ...lines].join("\r\n");
  return new Response(body, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="altair-haccp-${m}-${scope.period.from}-${scope.period.to}-${todayParis()}.csv"`, "Cache-Control": "no-store" } });
}
