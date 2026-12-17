import "server-only";
import { headers } from "next/headers";
import QRCode from "qrcode";
import { formatPairingCode, PAIRING_MINUTES } from "@/lib/services/account/tablets";
import { publicOrigin } from "@/lib/http/public-origin";

export type PairingState = {
  status: "idle" | "success" | "error";
  message: string | null;
  code?: string;
  url?: string;
  qrSvg?: string;
};

/** Code d'appairage à afficher : le code, le lien direct et son QR code (à scanner avec l'appareil photo de la tablette ou du téléphone). */
export async function pairingState(code: string): Promise<PairingState> {
  const h = await headers();
  const origin = publicOrigin(h);
  const url = `${origin}/tablette?code=${formatPairingCode(code)}`;
  return {
    status: "success",
    message: `Code valable ${PAIRING_MINUTES} minutes, une seule fois.`,
    code: formatPairingCode(code),
    url,
    qrSvg: await QRCode.toString(url, { type: "svg", margin: 1 }),
  };
}
