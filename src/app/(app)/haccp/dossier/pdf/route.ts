import { currentSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { dossierPeriodError, haccpDossier } from "@/lib/services/haccp-dossier";
import { todayParis } from "@/lib/web/scope";

const isDate = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const slug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase();

/** Dossier HACCP en PDF pour un établissement et une période (un an au plus). */
export async function GET(req: Request) {
  const s = await currentSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx.role, "haccp.view")) return new Response("Accès refusé", { status: 403 });
  const sp = new URL(req.url).searchParams;
  const e = sp.get("e") ?? "", from = sp.get("from"), to = sp.get("to");
  if (!isDate(from) || !isDate(to)) return new Response("Période invalide.", { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  const period = { from, to };
  const err = dossierPeriodError(period);
  if (err) return new Response(err, { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  try {
    const d = await haccpDossier(s.ctx, e, period);
    return new Response(new Uint8Array(d.bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="dossier-haccp-${slug(d.establishmentName)}-${from}-${to}-${todayParis()}.pdf"`, "Cache-Control": "no-store" } });
  } catch { return new Response("Accès refusé", { status: 403 }); }
}
