import { registerWalletDevice, unregisterWalletDevice } from "@/lib/services/marketing/loyalty-cards";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type P = { params: Promise<{ device: string; passType: string; serial: string }> };

/** Apple Wallet : un téléphone s'inscrit pour les mises à jour de la carte (audit Marketing MK-08, v0.584). */
export async function POST(req: Request, { params }: P) {
  const { device, passType, serial } = await params;
  let body: { pushToken?: unknown } = {};
  try {
    body = (await req.json()) as { pushToken?: unknown };
  } catch {
    return new Response(null, { status: 400 });
  }
  // Corps JSON valide mais pas un objet (« null », « 3 ») : refusé comme un corps illisible, pas une erreur 500.
  if (typeof body !== "object" || body === null) return new Response(null, { status: 400 });
  const status = await registerWalletDevice({
    deviceLibraryId: device,
    passTypeId: passType,
    serial,
    authorization: req.headers.get("authorization"),
    pushToken: body.pushToken,
  });
  return new Response(null, { status });
}

/** Apple Wallet : la carte a été retirée du téléphone. */
export async function DELETE(req: Request, { params }: P) {
  const { device, passType, serial } = await params;
  const status = await unregisterWalletDevice({
    deviceLibraryId: device,
    passTypeId: passType,
    serial,
    authorization: req.headers.get("authorization"),
  });
  return new Response(null, { status });
}
