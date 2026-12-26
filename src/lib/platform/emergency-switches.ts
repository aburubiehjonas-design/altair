import { rlsEnabled } from "@/lib/db/tenant";
import { schedulerPlacement } from "@/lib/scheduler-placement";

type Env = Record<string, string | undefined>;

/**
 * Interrupteurs d'urgence du RUNBOOK restés actifs sur le serveur en ligne (C14-155). Oubliés après l'incident, rien ne le
 * disait : « Santé du site » affichait « E-mails : OK » alors que plus aucun e-mail ne partait. `null` hors production :
 * en développement et dans les tests, ces réglages sont normaux. `superuser` : le site est connecté au compte propriétaire.
 */
export function emergencySwitches(
  env: Env,
  superuser: boolean,
): { status: "ok" | "attention" | "panne"; parts: string[] } | null {
  if (env.ALTAIR_ENV !== "production") return null;
  const rlsOff = !rlsEnabled(env);
  const parts = [
    rlsOff && "séparation des restaurants en base coupée (ALTAIR_RLS)",
    superuser && "site connecté au compte propriétaire de la base (ALTAIR_APP_DB)",
    env.ALTAIR_MAIL_TRANSPORT === "log" && "aucun e-mail ne part (ALTAIR_MAIL_TRANSPORT)",
    env.ALTAIR_PUSH_TRANSPORT === "log" && "aucune notification ne part (ALTAIR_PUSH_TRANSPORT)",
    schedulerPlacement(env) === "coupe" && "tâches automatiques arrêtées (ALTAIR_SCHEDULER)",
    env.ALTAIR_RAPPELCONSO === "off" && "rappels de produits non lus (ALTAIR_RAPPELCONSO)",
    env.ALTAIR_CONTEXT_SYNC === "off" && "INSEE et météo non lus (ALTAIR_CONTEXT_SYNC)",
  ].filter((x): x is string => !!x);
  return { status: rlsOff ? "panne" : parts.length ? "attention" : "ok", parts };
}
