import { routeSession } from "@/lib/auth/session";
import { xlsxDoc } from "@/lib/reports/xlsx";
import { AccountError } from "@/lib/services/account/account";
import { exportMyAccount } from "@/lib/services/account/my-account";
import { requestIp } from "@/lib/web/request-ip";
import { todayParis } from "@/lib/web/scope";

/** Copie des données du compte connecté, et de lui seul (RGPD, accès et portabilité ; audit 360° C18-008). */
export async function GET(req: Request) {
  const s = await routeSession();
  // Une tablette du restaurant n'est le compte de personne.
  if (!s || s.tablet) return new Response("Non authentifié", { status: 401 });
  try {
    const { head, rows } = await exportMyAccount(s.user.id, { ip: requestIp(req) });
    return new Response(Buffer.from(await xlsxDoc("Mes données", head, rows)), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="altair-mes-donnees-${todayParis()}.xlsx"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof AccountError) return new Response(e.message, { status: 403 });
    throw e;
  }
}
