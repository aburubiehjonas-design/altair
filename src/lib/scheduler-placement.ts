/**
 * Où tournent les tâches planifiées (audit d'architecture ARC-25, v0.623).
 *
 * - « ici »    : ce processus lance le planificateur (production, ALTAIR_SCHEDULER différent de off). C'est le cas de
 *                l'application par défaut, et du conteneur « worker » quand ALTAIR_WORKER=on.
 * - « worker » : l'application ne le lance pas parce que le conteneur « worker » s'en charge (ALTAIR_WORKER=on).
 * - « coupe »  : personne ici (développement, test, candidat du déploiement, interrupteur du RUNBOOK).
 */
export type SchedulerPlacement = "ici" | "worker" | "coupe";

export function schedulerPlacement(env: Record<string, string | undefined> = process.env): SchedulerPlacement {
  if (env.NODE_ENV !== "production") return "coupe";
  if (env.ALTAIR_SCHEDULER !== "off") return "ici";
  return env.ALTAIR_WORKER === "on" ? "worker" : "coupe";
}
