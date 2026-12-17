import { routeSession } from "@/lib/auth/session";
import { readCashPhoto, readWithdrawalPhoto } from "@/lib/services/finance/cash-counts";
import { readIncidentPhoto } from "@/lib/services/haccp/incidents";
import { readLogbookPhoto } from "@/lib/services/compliance/logbook";
import { photoHeaders } from "@/lib/services/haccp/photo-proof";

/** Photos du service (cahier de liaison, incident, ticket de caisse, reçu de sortie) : ?type=liaison|incident|caisse|sortie&id=… ; droits vérifiés par chaque service. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  const u = new URL(req.url);
  const id = u.searchParams.get("id") ?? "",
    type = u.searchParams.get("type");
  try {
    const p =
      type === "liaison"
        ? await readLogbookPhoto(s.ctx, id)
        : type === "incident"
          ? await readIncidentPhoto(s.ctx, id)
          : type === "caisse"
            ? await readCashPhoto(s.ctx, id)
            : type === "sortie"
              ? await readWithdrawalPhoto(s.ctx, id)
              : null;
    if (!p) return new Response("Photo introuvable", { status: 404 });
    return new Response(new Uint8Array(p.data), { headers: photoHeaders(p.mime) });
  } catch {
    return new Response("Photo introuvable", { status: 404 });
  }
}
