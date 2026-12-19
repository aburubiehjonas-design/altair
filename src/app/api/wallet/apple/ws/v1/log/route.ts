export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Apple Wallet : messages d'erreur envoyés par les téléphones (aide au réglage), gardés dans le journal du serveur. */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { logs?: unknown };
    const logs = Array.isArray(body.logs) ? body.logs.slice(0, 20).map((l) => String(l).slice(0, 300)) : [];
    if (logs.length) console.warn("[apple wallet] téléphone :", logs.join(" | "));
  } catch {
    /* corps illisible : ignoré */
  }
  return new Response(null, { status: 200 });
}
