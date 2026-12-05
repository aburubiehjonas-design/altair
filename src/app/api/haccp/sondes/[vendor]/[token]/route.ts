import { HaccpError } from "@/lib/haccp/errors";
import { SENSOR_VENDORS, type SensorVendor } from "@/lib/haccp/sensor-vendors";
import { ingestGatewayPayload, SensorAuthError } from "@/lib/services/haccp-sensors";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Type": "application/json; charset=utf-8", "Referrer-Policy": "no-referrer" };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
const TOKEN_RE = /^alts_[A-Za-z0-9_-]{20,100}$/;

type Params = { params: Promise<{ vendor: string; token: string }> };

async function handle(vendor: string, token: string, read: () => Promise<unknown>) {
  if (!SENSOR_VENDORS.some((v) => v.code === vendor)) return json(404, { error: "Fabricant inconnu." });
  if (!TOKEN_RE.test(token)) return json(401, { error: "Jeton de passerelle illisible." });
  let payload: unknown;
  try { payload = await read(); } catch { return json(400, { error: "Corps JSON attendu." }); }
  try {
    const r = await ingestGatewayPayload(token, vendor as SensorVendor, payload);
    return json(r.status === "stored" ? 201 : 202, r);
  } catch (e) {
    if (e instanceof SensorAuthError) return json(401, { error: e.message });
    if (e instanceof HaccpError) return json(400, { error: e.message });
    console.error("[passerelle capteurs]", e);
    return json(500, { error: "Erreur technique : mesure non enregistrée." });
  }
}

/**
 * Passerelle d'un fabricant de capteurs (v0.188, INTEGRATION_REGISTRY.md « Sondes de température ») :
 * POST JSON pour Disruptive Technologies (Data Connector) et The Things Stack (webhook uplink) ;
 * GET avec paramètres pour Shelly (action HTTP : &device=…&tC=${ev.tC}). Le jeton de la passerelle est dans l'adresse.
 * Réponses : 201 relevé enregistré ; 202 reçu (non gardé, pile/réseau, appareil à rattacher, événement ignoré) ; 400 ; 401.
 */
export async function POST(req: Request, { params }: Params) {
  const { vendor, token } = await params;
  if (vendor === "shelly") return handle(vendor, token, async () => new URL(req.url).searchParams);
  if (Number(req.headers.get("content-length") ?? "0") > 64_000) return json(413, { error: "Corps trop volumineux." });
  return handle(vendor, token, () => req.json());
}

export async function GET(req: Request, { params }: Params) {
  const { vendor, token } = await params;
  if (SENSOR_VENDORS.some((v) => v.code === vendor) && vendor !== "shelly") return json(405, { error: "Méthode POST attendue pour ce fabricant." });
  return handle(vendor, token, async () => new URL(req.url).searchParams);
}
