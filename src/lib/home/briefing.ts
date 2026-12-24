/**
 * Briefing du service (audit UX du 19/12/2026, lot 5, F1) : en tête de l'accueil, ce qui attend l'équipe aujourd'hui, lisible
 * en 30 secondes. Règles pures ; les données viennent de `serviceBriefing` (src/lib/services/steering/service-briefing.ts).
 * Une partie illisible s'affiche « Donnée manquante », jamais 0.
 */
export type BriefingShift = { startTime: string; endTime: string; employeeId: string | null; noShow?: boolean };
export type BriefingAbsence = { employeeId: string; part: string };

/**
 * Service du midi : prise de poste avant 14 h ; du soir : à partir de 14 h, ou un poste du matin qui dure jusqu'à 20 h au
 * moins (une journée continue de 11 h à 23 h fait les deux services). Une personne compte une fois par service. Une
 * absence posée ne retire pas le shift du planning : la personne est comptée à part, « à remplacer », jamais comme présente.
 */
export function splitServices(
  shifts: readonly BriefingShift[],
  absences: readonly BriefingAbsence[] = [],
): {
  midi: number;
  soir: number;
  open: number;
  away: number;
} {
  const midi = new Set<string>(),
    soir = new Set<string>(),
    away = new Set<string>();
  let open = 0;
  for (const s of shifts) {
    const id = s.employeeId;
    if (!id) {
      open++;
      continue;
    }
    const noon = s.startTime < "14:00";
    // Une fin avant l'heure de début est le lendemain.
    const evening = !noon || s.endTime >= "20:00" || s.endTime <= s.startTime;
    const off = (part: string) =>
      s.noShow || absences.some((a) => a.employeeId === id && (a.part === "journee" || a.part === part));
    if (noon) (off("matin") ? away : midi).add(id);
    if (evening) (off("apres_midi") ? away : soir).add(id);
  }
  return { midi: midi.size, soir: soir.size, open, away: away.size };
}
