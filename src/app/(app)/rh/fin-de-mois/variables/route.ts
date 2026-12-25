import { DomainError } from "@/lib/errors";
import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError, canReadPayroll, hasPermission } from "@/lib/auth/permissions";
import { closingSnapshot, monthVariables } from "@/lib/services/finance/month-close";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { xlsxDoc } from "@/lib/reports/xlsx";
import { visibleFields, type VariableRow } from "@/lib/team/month-close";
import { requestIp } from "@/lib/web/request-ip";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/**
 * Variables de paie du mois en Excel (?e=établissement&mois=AAAA-MM), une ligne par salarié : données du jour, ou
 * version envoyée avec `version=N` (telle que la comptable l'a reçue). Montants seulement avec les données sensibles.
 */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!canReadPayroll(s.ctx)) return new Response("Accès refusé", { status: 403 });
  const q = new URL(req.url).searchParams;
  const est = q.get("e") ?? "",
    month = q.get("mois") ?? "",
    version = q.get("version");
  if (
    !/^[0-9a-f-]{36}$/i.test(est) ||
    !/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(month) ||
    (version !== null && !/^\d{1,4}$/.test(version))
  )
    return new Response("Paramètres invalides", { status: 400 });
  let rows: VariableRow[];
  try {
    rows = version
      ? ((await closingSnapshot(s.ctx, est, month, Number(version))).snapshot as VariableRow[])
      : await monthVariables(s.ctx, est, month);
  } catch (e) {
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    // Une panne (base, réseau) n'est pas un mois introuvable : elle remonte au suivi des erreurs.
    if (!(e instanceof DomainError)) throw e;
    return new Response("Introuvable", { status: 404 });
  }
  const fields = visibleFields(hasPermission(s.ctx, "team.sensitive"));
  const bytes = xlsxDoc(
    `Variables ${month}`,
    ["Salarié", "Équipe", ...fields.map((f) => f.label)],
    rows.map((r) => [r.name, r.team, ...fields.map((f) => r.values[f.key] ?? "")]),
  );
  const fileName = `altair-variables-paie-${month}${version ? `-v${version}` : ""}.xlsx`;
  await logGeneratedDownload(s.ctx, {
    // Le rôle Comptable lit la paie (clock.view + données sensibles) sans gérer la pointeuse : son téléchargement est
    // journalisé sous clock.view (avant le 20/12/2026, il échouait sur clock.manage).
    permission: hasPermission(s.ctx, "clock.manage") ? "clock.manage" : "clock.view",
    source: "data_export",
    // Le nom du fichier est le même pour tous les restaurants : le suivi d'envoi lit l'établissement ici (C19-115).
    entityId: est,
    fileName,
    disposition: "attachment",
    bytes,
    ip: requestIp(req),
  });
  return new Response(Buffer.from(bytes), {
    headers: {
      "Content-Type": XLSX,
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
    },
  });
}
