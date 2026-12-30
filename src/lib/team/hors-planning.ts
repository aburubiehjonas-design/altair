/**
 * Qui manque au planning, et pourquoi (tour 255). Le planning ne montre que les salariés sous contrat : dans un restaurant qui
 * démarre, une fiche importée sans contrat n'y apparaissait jamais, et rien ne le disait. Calcul pur, aucune lecture en base.
 */
type Fiche = { id: string; firstName: string; lastName: string; archivedAt: Date | null; planningHidden: boolean };
type Contrat = { employeeId: string; startDate: string };

export type HorsPlanning = {
  /** Fiches actives du restaurant. */
  effectif: number;
  /** Jamais eu de contrat dans ALTAIR : absents de toutes les semaines. */
  sansContrat: { id: string; firstName: string; lastName: string }[];
  /** Premier jour du prochain contrat après cette semaine. */
  prochain: string | null;
};

export function horsPlanning(fiches: readonly Fiche[], contrats: readonly Contrat[], fin: string): HorsPlanning {
  const actives = fiches.filter((e) => !e.archivedAt);
  const ids = new Set(actives.map((e) => e.id));
  const avec = new Set(contrats.map((c) => c.employeeId));
  return {
    effectif: actives.length,
    sansContrat: actives
      .filter((e) => !avec.has(e.id) && !e.planningHidden)
      .map(({ id, firstName, lastName }) => ({ id, firstName, lastName })),
    prochain:
      contrats
        .filter((c) => ids.has(c.employeeId) && c.startDate > fin)
        .map((c) => c.startDate)
        .sort()[0] ?? null,
  };
}
