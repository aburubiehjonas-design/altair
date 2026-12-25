/** Quand la cloche a le droit de redemander son nombre au serveur. Module pur, testé seul. */
export type BellReason = "page" | "retour" | "minute";

/** Délai minimal entre deux demandes, selon ce qui la déclenche. */
const GAP_MS: Record<BellReason, number> = { page: 5_000, retour: 5_000, minute: 50_000 };
/** Sans geste depuis ce délai, plus de demande chaque minute : elle garderait la session ouverte sur un écran oublié. */
const IDLE_MS = 5 * 60_000;

export function bellMayAsk(v: {
  why: BellReason;
  now: number;
  asked: number;
  active: number;
  visible: boolean;
}): boolean {
  if (!v.visible || v.now - v.asked < GAP_MS[v.why]) return false;
  return v.why !== "minute" || v.now - v.active < IDLE_MS;
}
