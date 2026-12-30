/** Émargement d'une grande équipe au téléphone (tour 231) : 200 lignes faisaient une page de 77 000 pixels. */

/** Au-delà, les lignes sans surprise se replient et l'écran propose « À regarder ». */
export const LISTE_LONGUE = 20;

type Pointage = { offPlan: boolean; status: string } | null;
type Ligne = {
  status: string;
  real: { breakUnended?: unknown; farFromPlan?: unknown } | null;
  clocked: { in: Pointage; out: Pointage };
};

/** Rien à vérifier : déjà traité, pas encore l'heure, ou arrivée et départ pointés comme prévu. */
export function sansSurprise(r: Ligne): boolean {
  if (["valide", "absent_valide", "a_venir", "annule"].includes(r.status)) return true;
  if (r.status === "en_cours") return !!r.clocked.in && !r.clocked.in.offPlan && r.clocked.in.status === "ok";
  if (r.status !== "a_traiter" || !r.real || r.real.breakUnended || r.real.farFromPlan) return false;
  return [r.clocked.in, r.clocked.out].every((p) => !!p && !p.offPlan && p.status === "ok");
}
