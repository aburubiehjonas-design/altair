import { STORE_APPS, storeAppOwns, type StoreAppDef } from "@/lib/pwa/store-apps";
import { isNativeEndpoint, parseNativeEndpoint } from "./native-push";

export interface PushDevice {
  endpoint: string;
  label: string;
}

/**
 * Application des stores d'un appareil enregistré, ou null (navigateur). iPhone : lue dans l'adresse ; Android : l'adresse
 * Firebase ne la dit pas, elle est au début du nom donné par le serveur à l'enregistrement (« ALTAIR - HACCP sur Android »).
 */
export function deviceApp(d: PushDevice): StoreAppDef | null {
  if (!isNativeEndpoint(d.endpoint)) return null;
  const t = parseNativeEndpoint(d.endpoint);
  if (t?.kind === "apns") return STORE_APPS.find((a) => a.bundleId === t.topic) ?? null;
  return STORE_APPS.find((a) => d.label.startsWith(`${a.storeName} sur `)) ?? null;
}

/**
 * Appareils d'une personne à prévenir pour cette page (audit 360°, chantier 16). Avec trois applications ALTAIR sur le même
 * téléphone, la même alerte arrivait trois fois, et deux des trois ouvraient une page absente de leur application. Quand au
 * moins une application contient la page, les autres applications ne sont pas prévenues ; les navigateurs le sont toujours.
 * Page commune (Mon compte…) ou contenue par aucune : tous les appareils, pour ne jamais perdre une alerte.
 */
export function devicesForHref<T extends PushDevice>(devices: readonly T[], href: string | null): T[] {
  if (!href) return [...devices];
  const owners = new Set(
    devices.filter((d) => {
      const app = deviceApp(d);
      return app && storeAppOwns(app, href);
    }),
  );
  return owners.size ? devices.filter((d) => owners.has(d) || !deviceApp(d)) : [...devices];
}
