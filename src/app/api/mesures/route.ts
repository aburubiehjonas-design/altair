import { recordClientMeasures } from "@/lib/services/platform/client-measures";
import { readLimitedText } from "@/lib/http/limited-body";
import { requestIp } from "@/lib/web/request-ip";

/**
 * Mesures des vrais utilisateurs (PERF-15, v0.643) : Core Web Vitals et erreurs envoyées par `navigator.sendBeacon`.
 * Sans session (le site public mesure aussi) ; 16 Ko au plus, 30 mesures, 120 par minute et par adresse. Toujours 204.
 */
export async function POST(req: Request) {
  // Taille réellement lue, pas celle annoncée (envoi « chunked », audit cyber du 20/12/2026, CX-01).
  const text = await readLimitedText(req, 16_384);
  if (text === null) return new Response(null, { status: 413 });
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    return new Response(null, { status: 400 });
  }
  await recordClientMeasures(body, { userAgent: req.headers.get("user-agent"), ip: requestIp(req) }).catch(() => 0);
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
