/**
 * Liens universels et remplissage des mots de passe des applis des stores (AP2-03, audit applis v0.705, lot 3).
 *
 * - iPhone : fichier « apple-app-site-association » servi par le site. « applinks » ouvre un lien altair.paris dans
 *   l'appli installée ; « webcredentials » propose les mots de passe enregistrés pour altair.paris (trousseau iCloud) dans
 *   l'appli. Il faut l'identifiant d'équipe Apple (ALTAIR_APNS_TEAM_ID, déjà posé par le déploiement) ; sans lui, rien.
 * - Android : « assetlinks.json » avec l'empreinte SHA-256 du certificat de signature Google Play de chaque appli
 *   (ALTAIR_ANDROID_CERT_SHA256, plusieurs séparées par des virgules : Play Console › Intégrité de l'appli). Sans elle, rien.
 * Règles pures, sans base. Sources : developer.apple.com « Supporting associated domains », developer.android.com
 * « Verify Android App Links » (lues le 21/12/2026).
 */
import { STORE_APPS } from "./store-apps";

/** Pages qui ne doivent jamais ouvrir l'appli (lien ouvert dans le navigateur) : fichiers signés et API. */
const EXCLUDED = ["/ouvrir/*", "/api/*", "/.well-known/*"];

export function appleAppSiteAssociation(teamId: string | null | undefined) {
  const team = (teamId ?? "").trim();
  if (!/^[A-Z0-9]{10}$/.test(team)) return null;
  const ids = STORE_APPS.map((a) => `${team}.${a.bundleId}`);
  // Chaque appli ne prend que les pages de son module (sinon un lien HACCP pourrait ouvrir l'appli MARKETING).
  return {
    applinks: {
      details: STORE_APPS.map((a) => ({
        appIDs: [`${team}.${a.bundleId}`],
        components: [
          ...EXCLUDED.map((p) => ({ "/": p, exclude: true })),
          ...(a.desktop ?? []).flatMap((p) => [
            { "/": p, exclude: true },
            { "/": `${p}/*`, exclude: true },
          ]),
          ...a.paths.flatMap((p) => [{ "/": p }, { "/": `${p}/*` }]),
        ],
      })),
    },
    webcredentials: { apps: ids },
  };
}

export function androidAssetLinks(fingerprints: string | null | undefined) {
  const prints = (fingerprints ?? "")
    .split(",")
    .map((f) => f.trim().toUpperCase())
    .filter((f) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(f));
  if (!prints.length) return null;
  return STORE_APPS.map((a) => ({
    relation: ["delegate_permission/common.handle_all_urls", "delegate_permission/common.get_login_creds"],
    target: { namespace: "android_app", package_name: a.bundleId, sha256_cert_fingerprints: prints },
  }));
}
