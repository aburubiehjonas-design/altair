/** Fin de mois : nom affiché d'un salarié. */
export const fullName = (e: { firstName: string; lastName: string; birthName: string }) =>
  `${e.firstName} ${e.lastName || e.birthName}`.trim();
