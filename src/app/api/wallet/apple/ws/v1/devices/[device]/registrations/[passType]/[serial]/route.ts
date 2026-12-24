import { parseJson, readLimitedText } from "@/lib/http/limited-body";
import { registerWalletDevice, unregisterWalletDevice } from "@/lib/services/marketing/loyalty-cards";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Un jeton de notification Apple fait moins de 200 caractères. */
const MAX_BODY = 4_096;

type P = { params: Promise<{ device: string; passType: string; serial: string }> };

/** Apple Wallet : un téléphone s'inscrit pour les mises à jour de la carte (audit Marketing MK-08, v0.584). */
export async function POST(req: Request, { params }: P) {
  const { device, passType, serial } = await params;
  const text = await readLimitedText(req, MAX_BODY);
  if (text === null) return new Response(null, { status: 413 });
  const body = parseJson(text) as { pushToken?: unknown } | null;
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
