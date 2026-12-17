import { bearerToken } from "@/lib/haccp/automation";
import { HaccpError } from "@/lib/haccp/errors";
import { readLimitedText } from "@/lib/http/limited-body";
import { ingestSensorReading, SensorAuthError } from "@/lib/services/haccp/haccp-sensors";

export const dynamic = "force-dynamic";
const headers = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Type": "application/json; charset=utf-8",
};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });

/**
 * Mesure d'une sonde de température connectée (v0.136, INTEGRATION_REGISTRY.md « Sondes de température »).
 * En-tête : Authorization: Bearer <jeton de la sonde> ; corps JSON : { "temperature": "3.4", "measuredAt"?: "2026-11-30T10:00:00Z" }.
 * Réponses : 201 relevé enregistré, 202 mesure reçue mais non conservée (intervalle), 400 mesure illisible, 401 jeton refusé.
 */
export async function POST(req: Request) {
  const token = bearerToken(req.headers.get("authorization"));
  if (!token) return json(401, { error: "Jeton de sonde manquant (en-tête Authorization: Bearer …)." });
  // Taille réellement lue, pas celle annoncée (S-17).
  const raw = await readLimitedText(req, 4096);
  if (raw === null) return json(413, { error: "Corps trop volumineux." });
  let body: { temperature?: unknown; measuredAt?: unknown };
  try {
    body = JSON.parse(raw) as typeof body;
  } catch {
    return json(400, { error: 'Corps JSON attendu : { "temperature": "3.4" }.' });
  }
  if (!body || typeof body !== "object") return json(400, { error: "Corps JSON attendu." });
  try {
    const r = await ingestSensorReading(token, { temperature: body.temperature, measuredAt: body.measuredAt });
    return json(r.stored ? 201 : 202, {
      stored: r.stored,
      conform: r.conform,
      correctiveActionOpened: !!r.correctiveActionId,
    });
  } catch (e) {
    if (e instanceof SensorAuthError) return json(401, { error: e.message });
    if (e instanceof HaccpError) return json(400, { error: e.message });
    console.error("[sondes HACCP]", e);
    return json(500, { error: "Erreur technique : mesure non enregistrée." });
  }
}
