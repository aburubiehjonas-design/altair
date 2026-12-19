/**
 * Briefing du service (audit UX du 19/12/2026, lot 5, F1) : en tête de l'accueil, ce qui attend l'équipe aujourd'hui, lisible
 * en 30 secondes. Règles pures ; les données viennent de `serviceBriefing` (src/lib/services/steering/service-briefing.ts).
 * Une partie illisible s'affiche « Donnée manquante », jamais 0.
 */
export type BriefingShift = { startTime: string; employeeId: string | null };

/** Service du midi : prise de poste avant 15 h ; du soir : à partir de 15 h. */
export function splitServices(shifts: readonly BriefingShift[]): {
  midi: number;
  soir: number;
  open: number;
} {
  let midi = 0,
    soir = 0,
    open = 0;
  for (const s of shifts) {
    if (!s.employeeId) {
      open++;
      continue;
    }
    if (s.startTime < "15:00") midi++;
    else soir++;
  }
  return { midi, soir, open };
}
