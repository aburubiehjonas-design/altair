import { DomainError } from "@/lib/errors";
import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { personnelRegister } from "@/lib/services/team/team-lecture";
import { seesCivilStatus } from "@/lib/services/team/team-commun";
import { resolveEstablishmentScope } from "@/lib/services/core/scope";
import { listEstablishments } from "@/lib/services/account/structure";
import { registerCsv } from "@/lib/team/register-csv";
import { todayParis } from "@/lib/web/scope";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";

/** Registre unique du personnel (C. trav. L1221-13 et D1221-23 à D1221-26), une ligne par embauche. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "team.view")) return new Response("Accès refusé", { status: 403 });
  const wanted = new URL(req.url).searchParams.get("e");
  const ests = await listEstablishments(s.ctx);
  let ids: string[];
  try {
    ids = await resolveEstablishmentScope(s.ctx, wanted && ests.some((e) => e.e.id === wanted) ? wanted : "all");
  } catch (e) {
    // Un refus attendu seulement : une panne de base remonte au lieu de passer pour un manque de droits.
    if (!(e instanceof DomainError)) throw e;
    return new Response("Accès refusé", { status: 403 });
  }
  const rows = await personnelRegister(s.ctx, ids);
  // Titre de travail (ADR-095) : colonnes présentes pour tous, renseignées seulement pour team.sensitive (le service rend null sinon).
  const body = registerCsv(rows, !hasPermission(s.ctx, "team.sensitive"), !seesCivilStatus(s.ctx));
  const fileName = `altair-registre-du-personnel-${todayParis()}.csv`;
  // Journal des fichiers générés (ADR-110) : inscrit avant de remettre le fichier.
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
