/**
 * Carte Apple Wallet (.pkpass, v0.571) : pass.json + images + manifest.json (empreintes SHA-1) + signature PKCS #7
 * détachée du manifeste, faite avec le certificat de la carte et le certificat intermédiaire Apple WWDR.
 * Format : https://developer.apple.com/documentation/walletpasses (vérifié le 18/12/2026).
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { zipSync } from "fflate";
import forge from "node-forge";
import type { AppleWalletConfig } from "./config";
import { stampsLabel, type WalletCard } from "./card";

const NAVY = "rgb(12,57,116)";

/**
 * Service web Apple (audit Marketing MK-08, v0.584) : adresse de base et jeton de la carte. Sans eux, la carte reste
 * figée au jour de son ajout (comportement v0.571).
 */
export type PassUpdates = { webServiceURL: string; authenticationToken: string };

export function passJson(
  card: WalletCard,
  cfg: Pick<AppleWalletConfig, "passTypeId" | "teamId">,
  updates?: PassUpdates | null,
) {
  return {
    ...(updates ? { webServiceURL: updates.webServiceURL, authenticationToken: updates.authenticationToken } : {}),
    formatVersion: 1,
    passTypeIdentifier: cfg.passTypeId,
    teamIdentifier: cfg.teamId,
    serialNumber: card.id,
    organizationName: card.establishment,
    description: `Carte de fidélité ${card.establishment}`,
    logoText: card.establishment,
    foregroundColor: "rgb(255,255,255)",
    labelColor: "rgb(214,224,240)",
    backgroundColor: NAVY,
    sharingProhibited: true,
    storeCard: {
      primaryFields: [{ key: "tampons", label: "Tampons", value: stampsLabel(card) }],
      secondaryFields: [
        { key: "recompense", label: "Récompense", value: card.rewardLabel },
        ...(card.firstName ? [{ key: "client", label: "Carte de", value: card.firstName }] : []),
      ],
      auxiliaryFields: [{ key: "disponibles", label: "Récompenses à prendre", value: card.available }],
      backFields: [
        {
          key: "aide",
          label: "Comment ça marche",
          value: `Montrez ce QR code au personnel à chaque visite : un tampon par visite, ${card.rewardLabel.toLowerCase()} tous les ${card.visitsPerReward} tampons. Carte à jour : ${card.url}`,
        },
      ],
    },
    barcodes: [{ format: "PKBarcodeFormatQR", message: card.url, messageEncoding: "iso-8859-1", altText: card.code }],
  };
}

/** Signature PKCS #7 détachée (DER) du manifeste. */
export function signManifest(
  manifest: Buffer,
  cfg: Pick<AppleWalletConfig, "p12" | "p12Password" | "wwdrPem">,
): Buffer {
  const p12 = forge.pkcs12.pkcs12FromAsn1(
    forge.asn1.fromDer(forge.util.createBuffer(Buffer.from(cfg.p12, "base64").toString("binary"))),
    cfg.p12Password,
  );
  const oid = (k: string) => forge.pki.oids[k] as string;
  const bag = (k: string) => p12.getBags({ bagType: oid(k) })[oid(k)]?.[0];
  const cert = bag("certBag")?.cert;
  const key = bag("pkcs8ShroudedKeyBag")?.key ?? bag("keyBag")?.key;
  if (!cert || !key) throw new Error("Certificat Apple Wallet incomplet (certificat ou clé absents du .p12).");
  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(manifest.toString("binary"));
  p7.addCertificate(cert);
  p7.addCertificate(forge.pki.certificateFromPem(cfg.wwdrPem));
  p7.addSigner({
    key: key as forge.pki.rsa.PrivateKey,
    certificate: cert,
    digestAlgorithm: oid("sha256"),
    authenticatedAttributes: [
      { type: oid("contentType"), value: oid("data") },
      { type: oid("messageDigest") },
      { type: oid("signingTime"), value: new Date() as unknown as string },
    ],
  });
  p7.sign({ detached: true });
  return Buffer.from(forge.asn1.toDer(p7.toAsn1()).getBytes(), "binary");
}

let icon: Buffer | null = null;
async function brandIcon() {
  return (icon ??= await readFile(path.join(process.cwd(), "public/brand/apple-touch-icon.png")));
}

/** Fichiers de la carte (sans signature), et leur manifeste. */
export async function passFiles(
  card: WalletCard,
  cfg: Pick<AppleWalletConfig, "passTypeId" | "teamId">,
  updates?: PassUpdates | null,
) {
  const png = await brandIcon();
  const files: Record<string, Buffer> = {
    "pass.json": Buffer.from(JSON.stringify(passJson(card, cfg, updates))),
    "icon.png": png,
    "icon@2x.png": png,
    "logo.png": png,
    "logo@2x.png": png,
  };
  const manifest = Buffer.from(
    JSON.stringify(
      Object.fromEntries(Object.entries(files).map(([n, b]) => [n, createHash("sha1").update(b).digest("hex")])),
    ),
  );
  return { files, manifest };
}

/** Le fichier .pkpass complet. */
export async function buildPkpass(
  card: WalletCard,
  cfg: AppleWalletConfig,
  updates?: PassUpdates | null,
): Promise<Buffer> {
  const { files, manifest } = await passFiles(card, cfg, updates);
  const all: Record<string, Uint8Array> = {
    ...Object.fromEntries(Object.entries(files).map(([n, b]) => [n, new Uint8Array(b)])),
    "manifest.json": new Uint8Array(manifest),
    signature: new Uint8Array(signManifest(manifest, cfg)),
  };
  return Buffer.from(zipSync(all, { level: 6 }));
}
