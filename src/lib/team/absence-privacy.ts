import { hasPermission, type AccessContext } from "@/lib/auth/permissions";

/**
 * Motif d'absence (chantier 13, C13-010) : santé, famille ou sanction ne regardent que la personne, la direction et les RH.
 * Qui voit l'équipe sans gérer les dossiers (chef de cuisine, contrôleur de gestion) lit « Absent ». Les repos, congés
 * payés, récupérations, jours fériés, formations et indisponibilités restent écrits, comme sur un planning affiché.
 */
const PLAIN_KINDS = new Set([
  "repos_hebdo",
  "conge_paye",
  "recuperation",
  "repos_comp_nuit",
  "recup_ferie",
  "recup_bande",
  "ferie",
  "formation",
  "indisponibilite",
]);
export const HIDDEN_ABSENCE = "absent";

export const seesAbsenceReason = (ctx: AccessContext): boolean =>
  hasPermission(ctx, "team.manage") || hasPermission(ctx, "team.sensitive");

export const visibleAbsenceKind = (ctx: AccessContext, kind: string): string =>
  PLAIN_KINDS.has(kind) || seesAbsenceReason(ctx) ? kind : HIDDEN_ABSENCE;

/** Planning imprimé ou affiché en cuisine : le motif de santé, de famille ou de sanction n'y figure pour personne (C02-051). */
export const postedAbsenceKind = (kind: string): string => (PLAIN_KINDS.has(kind) ? kind : HIDDEN_ABSENCE);

/** Copie des absences avec le motif lisible par ce membre ; le commentaire libre part avec le motif. */
export function withVisibleKinds<T extends { kind: string }>(ctx: AccessContext, rows: T[]): T[] {
  if (seesAbsenceReason(ctx)) return rows;
  return rows.map(
    (r) =>
      ({
        ...r,
        kind: visibleAbsenceKind(ctx, r.kind),
        ...("comment" in r ? { comment: null } : {}),
        ...("note" in r ? { note: null } : {}),
        ...("decisionNote" in r ? { decisionNote: null } : {}),
      }) as T,
  );
}
