import { currentSession } from "@/lib/auth/session";
import { markTouchedNotification } from "@/lib/services/core/feedback";

/** Alerte touchée sur le téléphone ou l'ordinateur : elle devient lue dans la cloche (audit 360°, chantier 16, tour 28). */
export async function POST(req: Request) {
  const s = await currentSession();
  if (s?.ctx && !s.tablet && !s.assistance)
    await markTouchedNotification(s.ctx.userId, new URL(req.url).searchParams.get("n") ?? "");
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
