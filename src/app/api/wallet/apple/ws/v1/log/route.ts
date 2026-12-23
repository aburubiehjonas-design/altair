export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Corps lu au plus : un téléphone envoie quelques lignes ; au-delà, la requête est ignorée (audit Marketing 23/12). */
const MAX_BODY = 16_384;

/**
 * Apple Wallet : messages d'erreur envoyés par les téléphones (aide au réglage), gardés dans le journal du serveur.
 * Adresse publique : retours à la ligne et caractères de contrôle remplacés, pour qu'un message ne fabrique pas de fausse
 * ligne dans le journal.
 */
export async function POST(req: Request) {
  try {
    if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return new Response(null, { status: 200 });
    const raw = await req.text();
    if (raw.length > MAX_BODY) return new Response(null, { status: 200 });
    const body = JSON.parse(raw) as { logs?: unknown };
    const logs = Array.isArray(body.logs)
      ? body.logs.slice(0, 20).map((l) =>
          String(l)
            .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ")
            .slice(0, 300),
        )
      : [];
    if (logs.length) console.warn("[apple wallet] téléphone :", logs.join(" | "));
  } catch {
    /* corps illisible : ignoré */
  }
  return new Response(null, { status: 200 });
}
