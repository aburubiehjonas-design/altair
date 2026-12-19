import { walletSerialsForDevice } from "@/lib/services/marketing/loyalty-cards";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Apple Wallet : numéros des cartes de ce téléphone changées depuis la dernière fois (204 si aucune). */
export async function GET(req: Request, { params }: { params: Promise<{ device: string; passType: string }> }) {
  const { device, passType } = await params;
  const r = await walletSerialsForDevice(device, passType, new URL(req.url).searchParams.get("passesUpdatedSince"));
  if (!r) return new Response(null, { status: 204 });
  return Response.json(r, { headers: { "Cache-Control": "no-store" } });
}
