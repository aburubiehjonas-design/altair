/** Outils communs aux réponses d'IA.LTAIR sur les registres HACCP. */
import { pluriel } from "@/lib/format/pluriel";
import type { ImportKind } from "@/lib/imports/haccp-history";
import type { Bloc } from "@/lib/ialtair/reponse";
import { countImportedRecords } from "@/lib/services/haccp/haccp-import";
import { LIGNES_MAX, SITES_MAX, type Demande } from "@/lib/services/steering/ialtair-commun";

export const lus = (d: Demande) => d.sites.slice(0, SITES_MAX);
/**
 * Lignes lues au plus dans un registre pour une réponse. Les listes s'arrêtaient à 2 000 ou 5 000 sans le dire : sur une année, le
 * compte était faux et un nom ancien « absent » (C01-549).
 */
export const LUES_MAX = 20_000;
/** Établissements non lus, et registre coupé : `lues` est le nombre de lignes reçues, par lecture. */
export const nonLus = (d: Demande, ...lues: number[]) => [
  ...(d.sites.length > SITES_MAX ? [`${SITES_MAX} établissements lus sur ${d.sites.length}.`] : []),
  ...(lues.some((n) => n >= LUES_MAX)
    ? ["Il y a trop de lignes pour tout compter : je lis les plus récentes. Demandez une période plus courte."]
    : []),
];
/**
 * Les lignes reprises d'un ancien logiciel ne sont pas dans les registres d'ALTAIR : « aucune réception en mars » était dit alors que
 * l'historique en montrait trente (C01-556). Le compte reste celui des saisies, et la réponse dit ce qu'il laisse de côté.
 */
export async function importees(d: Demande, kind: ImportKind, p: { from: string; to: string }): Promise<string[]> {
  const n = await countImportedRecords(
    d.ctx,
    lus(d).map((s) => s.id),
    p,
    kind,
  );
  return n
    ? [
        `${pluriel(n, "autre ligne vient", "autres lignes viennent")} de votre ancien logiciel sur ces dates : elles sont dans l'historique HACCP, pas dans ce compte.`,
      ]
    : [];
}
/** Au plus `LIGNES_MAX` lignes, et le nombre de celles qui ne sont pas montrées. */
export const lignesDe = (lignes: string[][], colonnes: string[], quoi: string): Pick<Bloc, "tableau"> =>
  lignes.length
    ? {
        tableau: {
          colonnes,
          lignes: lignes.slice(0, LIGNES_MAX),
          ...(lignes.length > LIGNES_MAX ? { reste: `${lignes.length - LIGNES_MAX} autres ${quoi}.` } : {}),
        },
      }
    : {};
