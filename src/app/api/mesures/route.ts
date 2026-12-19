import { recordClientMeasures } from "@/lib/services/platform/client-measures";
import { requestIp } from "@/lib/web/request-ip";

/**
 * Mesures des vrais utilisateurs (PERF-15, v0.643) : Core Web Vitals et erreurs envoyées par `navigator.sendBeacon`.
 * Sans session (le site public mesure aussi) ; 16 Ko au plus, 30 mesures, 120 par minute et par adresse. Toujours 204.
 */
export async function POST(req: Request) {
  const len = Number(req.headers.get("content-length") ?? "0");
  if (len > 16_384) return new Response(null, { status: 413 });
  let body: unknown = null;
  try {
    const text = await req.text();
    if (text.length > 16_384) return new Response(null, { status: 413 });
    body = JSON.parse(text);
  } catch {
    return new Response(null, { status: 400 });
  }
  await recordClientMeasures(body, { userAgent: req.headers.get("user-agent"), ip: requestIp(req) }).catch(() => 0);
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
