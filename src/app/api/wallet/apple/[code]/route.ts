import { markWallet, publicCard } from "@/lib/services/marketing/loyalty-cards";
import { appleWalletConfig } from "@/lib/wallet/config";
import { buildPkpass } from "@/lib/wallet/apple";
import { todayParis } from "@/lib/web/scope";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Carte Apple Wallet (.pkpass) à jour des tampons (v0.571). 404 sans carte ou sans identifiants Apple. */
export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const cfg = appleWalletConfig();
  const card = cfg ? await publicCard(code, todayParis()) : null;
  if (!cfg || !card) return new Response("Carte indisponible.", { status: 404 });
  try {
    const pkpass = await buildPkpass(card, cfg);
    await markWallet(code, "apple");
    return new Response(new Uint8Array(pkpass), {
      headers: {
        "Content-Type": "application/vnd.apple.pkpass",
        "Content-Disposition": `attachment; filename="fidelite-${card.code}.pkpass"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    console.error("[apple wallet]", e);
    return new Response("Carte Apple Wallet indisponible pour le moment.", { status: 503 });
  }
}
