import { readDeviceToken, requestMeta, setDeviceCookie } from "@/lib/auth/session";
import { withoutTenant } from "@/lib/db/tenant";
import { isThrottled } from "@/lib/services/core/auth";
import { linkSessionDevice, noteLoginDevice } from "@/lib/services/account/login-devices";
import { deliverAfterResponse } from "@/lib/web/mail-after";

/**
 * Session ouverte par la personne elle-même (connexion, invitation, inscription, installation) : appareil reconnu ou appris,
 * alerte s'il est nouveau. À appeler partout où une session s'ouvre avec un mot de passe : sans cela, le premier appareil d'un
 * compte invité restait inconnu et le suivant, celui d'un intrus peut-être, était appris sans alerte (C18-073).
 * Jamais bloquant pour la connexion.
 */
export async function retenirAppareil(userId: string, sessionToken: string): Promise<void> {
  try {
    const cookie = await readDeviceToken();
    const meta = await requestMeta();
    const d = await withoutTenant(async () => {
      const d = await noteLoginDevice(userId, cookie, meta);
      await linkSessionDevice(sessionToken, d.deviceId);
      return d;
    });
    await setDeviceCookie(d.token);
    if (d.mailOrganizationId) deliverAfterResponse(d.mailOrganizationId);
  } catch (e) {
    console.error("[auth] contrôle de l'appareil", e);
  }
}

/**
 * Nouveau mot de passe choisi par le lien reçu, alors que la connexion Internet du lieu est bloquée par les essais des autres :
 * l'appareil devient celui de la personne et peut se connecter. Sans cela, la connexion renvoyait vers « Mot de passe
 * oublié », qui renvoyait vers une connexion toujours refusée (C14-280). Rien n'est retenu si la connexion est libre.
 */
export async function reconnaitreSiReseauBloque(userId: string): Promise<void> {
  try {
    const meta = await requestMeta();
    if (!(await isThrottled(meta.ip))) return;
    const cookie = await readDeviceToken();
    const d = await withoutTenant(() => noteLoginDevice(userId, cookie, meta));
    await setDeviceCookie(d.token);
    if (d.mailOrganizationId) deliverAfterResponse(d.mailOrganizationId);
  } catch (e) {
    console.error("[auth] appareil après nouveau mot de passe", e);
  }
}
