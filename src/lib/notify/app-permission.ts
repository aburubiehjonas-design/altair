/**
 * Autorisation des notifications dans les applications des stores (tour 229) : ce qu'on propose, ce qu'on dit, et l'issue de
 * l'enregistrement du téléphone. Règles pures ; le pont avec l'application est dans `components/shell/app-push.tsx`.
 */
export type PermissionApp = "granted" | "denied" | "prompt" | "prompt-with-rationale";

/** « Plus tard » touché sans y penser : la question revient une fois ce délai passé, jamais avant. */
const REPROPOSER_MS = 14 * 24 * 3600 * 1000;

/** `garde` : « 1 » (avant la v0.30600) ou l'heure du dernier « Plus tard ». */
export function proposerNotifications(permission: PermissionApp, garde: string | null, maintenant: number): boolean {
  if (permission === "granted" || permission === "denied") return false;
  if (!garde) return true;
  const le = Number(garde);
  return le > 1 && maintenant - le >= REPROPOSER_MS;
}

export const REFUSEES =
  "Notifications refusées. Pour les recevoir : Réglages du téléphone, cette application, Notifications. Revenez ensuite ici, rien d'autre à faire.";
export const RECUES = "Ce téléphone recevra les notifications.";
export const SANS_REPONSE =
  "Notifications autorisées, mais ce téléphone n'a pas encore pu être enregistré. Vérifiez le réseau, puis réessayez.";

/** Le téléphone est-il vraiment enregistré ? Annoncé par le pont, attendu par le bouton « Activer sur ce téléphone ». */
const ISSUE = "altair:notifications-app";
export type Issue = { ok: boolean; message: string };
export const annoncerIssue = (i: Issue) => window.dispatchEvent(new CustomEvent<Issue>(ISSUE, { detail: i }));
export function attendreIssue(delaiMs = 12_000): Promise<Issue> {
  return new Promise((resolve) => {
    const fin = (i: Issue) => {
      clearTimeout(t);
      window.removeEventListener(ISSUE, recu);
      resolve(i);
    };
    const recu = (e: Event) => fin((e as CustomEvent<Issue>).detail);
    const t = setTimeout(() => fin({ ok: false, message: SANS_REPONSE }), delaiMs);
    window.addEventListener(ISSUE, recu);
  });
}
