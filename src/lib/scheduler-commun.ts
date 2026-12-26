/** Ce que partagent le planificateur et ses étapes : l'heure de Paris, l'adresse du site et la forme d'une étape. */

/** Adresse publique du site pour les liens des e-mails automatiques (aucune requête HTTP à laquelle la demander). */
export function publicAppUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.APP_URL) return env.APP_URL.replace(/\/$/, "");
  if (env.ALTAIR_DOMAIN && /^[a-z0-9.-]+$/i.test(env.ALTAIR_DOMAIN)) return `https://${env.ALTAIR_DOMAIN}`;
  return null;
}

/** Heure à Paris (0-23). */
export const parisHour = (now = new Date()) =>
  Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "numeric", hourCycle: "h23" })
      .formatToParts(now)
      .find((p) => p.type === "hour")?.value ?? 0,
  );

/** Heure à Paris « HH:MM » (envoi des rapports programmés à l'heure choisie). */
export const parisHHMM = (now = new Date()) => {
  const p = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Paris",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "00";
  return `${g("hour")}:${g("minute")}`;
};

/**
 * Une étape de la passe : un nom (journal, supervision) et le traitement. `module` : slug du registre dont l'étape dépend ;
 * l'étape est suspendue tant que ce module est masqué pour tout le monde (TECH-006), et reprend seule à sa réactivation.
 */
export interface SchedulerStep {
  name: string;
  run: () => Promise<unknown>;
  module?: string;
  /**
   * Tâche faite une seule fois par jour : son échec sonne tout de suite (C12-028). `run` rend `true` quand elle a vraiment
   * tourné pendant cette passe, ce qui ferme l'incident de la veille.
   */
  quotidienne?: boolean;
}

export const info = (msg: string) => console.info(`[planificateur] ${msg}`);
