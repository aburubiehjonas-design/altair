import { raisonLisible } from "@/lib/errors";
import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { myCalendarShifts } from "@/lib/services/team/employee-mon-planning";
import { shiftsToIcs } from "@/lib/team/my-calendar";
import { todayParis } from "@/lib/web/scope";

/**
 * Mon planning en fichier .ics (v0.632) : la semaine en cours et les 4 suivantes, à ouvrir dans l'agenda du téléphone.
 * Dans les applications des stores, le lien part dans le navigateur du téléphone par un lien signé (APP_FILE_ROUTES).
 */
export async function GET() {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  try {
    const { home, shifts } = await myCalendarShifts(s.ctx, todayParis());
    // Un fichier sans aucun shift est refusé par l'agenda du téléphone, avec un message en anglais ou sans un mot.
    if (!shifts.length)
      return new Response(
        "Aucun shift publié pour cette semaine et les quatre suivantes : il n'y a rien à ajouter à l'agenda.",
        { status: 422, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store" } },
      );
    const body = shiftsToIcs(shifts, { stamp: new Date(), home });
    return new Response(body, {
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Content-Disposition": 'inline; filename="mon-planning.ics"',
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    return new Response(raisonLisible(e, "ALTAIR a eu un problème : réessayez dans un instant."), {
      status: 422,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}
