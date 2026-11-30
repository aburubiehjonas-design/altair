import { currentSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { personnelRegister } from "@/lib/services/team";
import { resolveEstablishmentScope } from "@/lib/services/scope";
import { listEstablishments } from "@/lib/services/structure";
import { registerCsv } from "@/lib/team/register-csv";
import { todayParis } from "@/lib/web/scope";

/** Registre unique du personnel (C. trav. L1221-13 et D1221-23 à D1221-26), une ligne par embauche. */
export async function GET(req: Request) {
  const s = await currentSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx.role, "team.view")) return new Response("Accès refusé", { status: 403 });
  const wanted = new URL(req.url).searchParams.get("e");
  const ests = await listEstablishments(s.ctx);
  let ids: string[];
  try { ids = await resolveEstablishmentScope(s.ctx, wanted && ests.some((e) => e.e.id === wanted) ? wanted : "all"); } catch { return new Response("Accès refusé", { status: 403 }); }
  const rows = await personnelRegister(s.ctx, ids);
  // Titre de travail (ADR-095) : colonnes présentes pour tous, renseignées seulement pour team.sensitive (le service rend null sinon).
  const body = registerCsv(rows, !hasPermission(s.ctx.role, "team.sensitive"));
  return new Response(body, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="altair-registre-du-personnel-${todayParis()}.csv"`, "Cache-Control": "no-store" } });
}
