/**
 * Cartes de fidélité dans les Wallet (v0.571). Rien n'est actif sans les identifiants que le porteur crée lui-même et
 * range dans les secrets GitHub (le déploiement les écrit dans .env) : jamais dans le dépôt, jamais demandés en conversation.
 *
 * Apple Wallet : identifiant de type de carte (Pass Type ID) et certificat créés dans le compte Apple Developer d'AJM.
 * Google Wallet : compte émetteur (Google Pay & Wallet Console) et compte de service Google Cloud autorisé sur l'émetteur.
 */
export interface AppleWalletConfig {
  passTypeId: string;
  teamId: string;
  /** Certificat de la carte et sa clé (fichier .p12), en base64. */
  p12: string;
  p12Password: string;
  /** Certificat intermédiaire Apple WWDR (PEM), en base64. */
  wwdrPem: string;
}

export interface GoogleWalletConfig {
  issuerId: string;
  clientEmail: string;
  privateKey: string;
}

const env = (k: string, e: Record<string, string | undefined>) => (e[k] ?? "").trim();
const unb64 = (v: string) => Buffer.from(v, "base64").toString("utf8");

export function appleWalletConfig(e: Record<string, string | undefined> = process.env): AppleWalletConfig | null {
  const passTypeId = env("APPLE_WALLET_PASS_TYPE_ID", e),
    teamId = env("APPLE_WALLET_TEAM_ID", e),
    p12 = env("APPLE_WALLET_P12", e),
    wwdr = env("APPLE_WALLET_WWDR", e);
  if (!/^pass\.[\w.-]{3,100}$/.test(passTypeId) || !/^[A-Z0-9]{10}$/.test(teamId) || !p12 || !wwdr) return null;
  return {
    passTypeId,
    teamId,
    p12,
    p12Password: env("APPLE_WALLET_P12_PASSWORD", e) ? unb64(env("APPLE_WALLET_P12_PASSWORD", e)) : "",
    wwdrPem: unb64(wwdr),
  };
}

export function googleWalletConfig(e: Record<string, string | undefined> = process.env): GoogleWalletConfig | null {
  const issuerId = env("GOOGLE_WALLET_ISSUER_ID", e),
    sa = env("GOOGLE_WALLET_SERVICE_ACCOUNT", e);
  if (!/^\d{10,25}$/.test(issuerId) || !sa) return null;
  try {
    const j = JSON.parse(unb64(sa)) as { client_email?: string; private_key?: string };
    if (!j.client_email || !j.private_key?.includes("PRIVATE KEY")) return null;
    return { issuerId, clientEmail: j.client_email, privateKey: j.private_key };
  } catch {
    return null;
  }
}
