import type { PushLevel } from "./priority";

/**
 * Canaux de notification des applications Android (audit 360°, chantier 16, tour 36, C16-104). Depuis Android 8, c'est le
 * canal qui décide du son et de l'affichage en haut de l'écran ; la priorité du message ne compte plus. Sans canal à nous,
 * une chambre froide hors plage et un rapport de la semaine arrivaient tous les deux dans « Divers », avec le même son.
 *
 * Android ne relit plus l'importance d'un canal déjà créé : pour la changer, il faut un nouvel identifiant.
 * Appareil dont l'application n'a pas encore créé le canal : Firebase range l'alerte dans le canal par défaut, comme avant.
 */
export const ANDROID_CHANNELS: Record<
  PushLevel,
  { id: string; name: string; description: string; importance: 2 | 3 | 4; visibility: 0; vibration: boolean }
> = {
  urgent: {
    id: "altair_urgent",
    name: "Urgences",
    description: "Frigo hors plage, panne, sécurité du compte : son et affichage en haut de l'écran.",
    importance: 4,
    visibility: 0, // écran verrouillé : le contenu suit le réglage « masquer » du téléphone
    vibration: true,
  },
  normal: {
    id: "altair_normal",
    name: "Alertes",
    description: "Planning, commandes, rappels du jour : son habituel.",
    importance: 3,
    visibility: 0,
    vibration: true,
  },
  discret: {
    id: "altair_discret",
    name: "Résumés et rapports",
    description: "Sans son : résumés, rapports, avis des clients.",
    importance: 2,
    visibility: 0,
    vibration: false,
  },
};

type Channel = (typeof ANDROID_CHANNELS)[PushLevel];
type Push = { register(): Promise<void>; createChannel?: (channel: Channel) => Promise<void> };

/** Crée les canaux (sans effet s'ils existent), puis demande le jeton. Un canal refusé n'empêche jamais l'enregistrement. */
export async function registerDevice(push: Push, platform: string): Promise<void> {
  if (platform === "android")
    await Promise.all(
      Object.values(ANDROID_CHANNELS).map(async (c) => {
        try {
          await push.createChannel?.(c);
        } catch {
          /* Android 7 ou application ancienne : canal par défaut */
        }
      }),
    );
  await push.register();
}
