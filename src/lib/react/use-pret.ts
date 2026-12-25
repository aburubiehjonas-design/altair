import { useClientValue } from "@/lib/react/use-client-value";

/**
 * Faux dans la page envoyée par le serveur, vrai dès qu'elle réagit au doigt. Un formulaire sans `action` (seulement
 * `onSubmit`) garde son bouton inactif d'ici là : touché trop tôt, le navigateur rechargeait la page et effaçait la saisie.
 */
export const usePret = () => useClientValue(() => true, false);
