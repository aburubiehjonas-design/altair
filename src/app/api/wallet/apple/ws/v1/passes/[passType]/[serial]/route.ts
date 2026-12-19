import { walletPassBySerial } from "@/lib/services/marketing/loyalty-cards";
import { appleWalletConfig } from "@/lib/wallet/config";
import { buildPkpass } from "@/lib/wallet/apple";
import { todayParis } from "@/lib/web/scope";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Apple Wallet : la carte à jour (tampons du moment), demandée par le téléphone après une notification. */
export async function GET(req: Request, { params }: { params: Promise<{ passType: string; serial: string }> }) {
  const { passType, serial } = await params;
  const cfg = appleWalletConfig();
  const r = cfg ? await walletPassBySerial(passType, serial, req.headers.get("authorization"), todayParis()) : null;
  if (!cfg || !r) return new Response(null, { status: 401 });
  const since = Date.parse(req.headers.get("if-modified-since") ?? "");
  const updated = Math.floor(r.updatedAt.getTime() / 1000) * 1000;
  if (!Number.isNaN(since) && updated <= since) return new Response(null, { status: 304 });
  try {
    const pkpass = await buildPkpass(r.card, cfg, r.updates);
    return new Response(new Uint8Array(pkpass), {
      headers: {
        "Content-Type": "application/vnd.apple.pkpass",
        "Last-Modified": new Date(updated).toUTCString(),
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    console.error("[apple wallet]", e);
    return new Response(null, { status: 503 });
  }
}
