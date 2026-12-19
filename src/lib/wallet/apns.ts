/**
 * Notification Apple (APNs) qui prévient un téléphone qu'une carte Apple Wallet a changé (audit Marketing MK-08, v0.584).
 * Méthode documentée par Apple (« Adding a Web Service to Update Passes », lue le 18/12/2026) : HTTP/2 vers
 * api.push.apple.com, certificat et clé de la carte (le .p12 qui signe déjà les cartes), sujet = Pass Type ID, contenu `{}`.
 * Seul l'environnement de production d'APNs livre les mises à jour de cartes.
 */
import http2 from "node:http2";
import forge from "node-forge";
import type { AppleWalletConfig } from "./config";

const APNS_HOST = "https://api.push.apple.com";

/** Certificat et clé (PEM) tirés du .p12 de la carte. */
export function pemFromP12(cfg: Pick<AppleWalletConfig, "p12" | "p12Password">): { cert: string; key: string } {
  const p12 = forge.pkcs12.pkcs12FromAsn1(
    forge.asn1.fromDer(forge.util.createBuffer(Buffer.from(cfg.p12, "base64").toString("binary"))),
    cfg.p12Password,
  );
  const oid = (k: string) => forge.pki.oids[k] as string;
  const bag = (k: string) => p12.getBags({ bagType: oid(k) })[oid(k)]?.[0];
  const cert = bag("certBag")?.cert;
  const key = bag("pkcs8ShroudedKeyBag")?.key ?? bag("keyBag")?.key;
  if (!cert || !key) throw new Error("Certificat Apple Wallet incomplet (certificat ou clé absents du .p12).");
  return { cert: forge.pki.certificateToPem(cert), key: forge.pki.privateKeyToPem(key as forge.pki.rsa.PrivateKey) };
}

export type PushResult = { token: string; status: number; reason?: string };

/** Pousse `{}` à chaque jeton ; rend le statut APNs de chacun (410 ou 400 BadDeviceToken = jeton à oublier). */
export async function pushPassUpdates(
  tokens: readonly string[],
  cfg: AppleWalletConfig,
  host: string = APNS_HOST,
): Promise<PushResult[]> {
  if (!tokens.length) return [];
  const { cert, key } = pemFromP12(cfg);
  const client = http2.connect(host, { cert, key });
  const out: PushResult[] = [];
  try {
    for (const token of tokens) {
      if (!/^[0-9a-fA-F]{16,200}$/.test(token)) {
        out.push({ token, status: 400, reason: "BadDeviceToken" });
        continue;
      }
      out.push(
        await new Promise<PushResult>((resolve) => {
          const req = client.request({
            ":method": "POST",
            ":path": `/3/device/${token}`,
            "apns-topic": cfg.passTypeId,
            "content-type": "application/json",
          });
          let status = 0;
          let body = "";
          req.setTimeout(10_000, () => req.close(http2.constants.NGHTTP2_CANCEL));
          req.on("response", (h) => (status = Number(h[":status"] ?? 0)));
          req.on("data", (c: Buffer) => (body += c.toString("utf8")));
          req.on("end", () => {
            let reason: string | undefined;
            try {
              reason = body ? (JSON.parse(body) as { reason?: string }).reason : undefined;
            } catch {
              reason = undefined;
            }
            resolve({ token, status, reason });
          });
          req.on("error", (e) => resolve({ token, status: 0, reason: e.message }));
          req.end("{}");
        }),
      );
    }
  } finally {
    client.close();
  }
  return out;
}

/** Le jeton n'est plus valable : APNs répond 410 (appareil désinscrit) ou 400 BadDeviceToken. */
export const tokenIsDead = (r: PushResult) => r.status === 410 || (r.status === 400 && r.reason === "BadDeviceToken");
