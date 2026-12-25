import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { pathHidden, viewOf } from "@/lib/modules/packs";
import { kioskBoard } from "@/lib/services/team/emargement";
import { CURRENT_RELEASE } from "@/lib/releases";
import { DomainError } from "@/lib/errors";
import { parseJson, readLimitedText } from "@/lib/http/limited-body";
import { asText } from "@/lib/web/action-args";
import {
  kioskOfflineRequest,
  kioskPhotoRequest,
  kioskPunchRequest,
  kioskQrRequest,
  type PunchInput,
} from "@/app/(app)/pointeuse/borne/requetes";

const MAX_BODY = 6_000_000;
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Demandes de la borne de pointage (v0.894), tablette appairée ou compte ouvert. Une route plutôt que des actions serveur :
 * le navigateur envoie les actions une par une, donc une seule demande restée en suspens (Wi-Fi sans internet) bloquait
 * tous les pointages suivants, et une action en suspens ne peut pas être abandonnée. 401 : appareil retiré ou session
 * expirée. Corps en JSON exigé : un formulaire d'un autre site ne peut pas en envoyer.
 */
export async function POST(req: Request) {
  if (!/^application\/json\b/i.test(req.headers.get("content-type") ?? "")) return json({ error: "format" }, 415);
  const s = await routeSession();
  if (!s?.ctx || !s.org) return json({ error: "session" }, 401);
  if (!hasPermission(s.ctx, "clock.kiosk") || (!s.tablet && pathHidden("/pointeuse/borne", viewOf(s.org))))
    return json({ error: "droit" }, 403);
  const text = await readLimitedText(req, MAX_BODY);
  if (text === null) return json({ error: "taille" }, 413);
  const raw = parseJson(text);
  if (!raw || typeof raw !== "object") return json({ error: "format" }, 400);
  const body = raw as Record<string, unknown>;
  const input = {
    establishmentId: asText(body.establishmentId),
    employeeId: asText(body.employeeId),
    kind: asText(body.kind),
    photo: asText(body.photo) || null,
    signature: asText(body.signature) || null,
    mealTaken: typeof body.mealTaken === "boolean" ? body.mealTaken : null,
  } as PunchInput;
  switch (body.demande) {
    case "tableau":
      try {
        return json({ ...(await kioskBoard(s.ctx, input.establishmentId)), version: CURRENT_RELEASE.version });
      } catch (e) {
        if (e instanceof DomainError) return json({ error: "etablissement" }, 403);
        throw e;
      }
    case "pointer":
      return json(await kioskPunchRequest(s.ctx, input));
    case "photo":
      return json({ needed: await kioskPhotoRequest(s.ctx, input) });
    case "file":
      return json(await kioskOfflineRequest(s.ctx, body.items));
    case "qr":
      return json({ qr: await kioskQrRequest(s.ctx, input.establishmentId) });
    default:
      return json({ error: "demande" }, 400);
  }
}
