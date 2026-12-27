/** Lignes du journal qui se répètent à la suite, montrées en une seule (audit 360° C07-167). Aucune n'est retirée. */
export type LigneJournal = {
  action: string;
  label: string;
  summary: string;
  reason: string | null;
  userId: string | null;
  who: string | null;
  entityId: string | null;
  entityName: string | null;
  establishmentId: string | null;
  source: string | null;
};

/** La ligne qu'on lit, et celles qui la répètent. */
export type Groupe<T> = { r: T; suite: T[] };

const CONNEXION = ["auth.login", "auth.new_device"];

/** Même personne, même geste, même objet, même endroit. Une connexion et son alerte de nouvel appareil vont ensemble. */
function signature(r: LigneJournal, jour: string | null) {
  const geste = CONNEXION.includes(r.action) ? ["connexion"] : [r.action, r.label, r.summary, r.reason];
  return JSON.stringify([jour, r.userId, r.who, r.entityId, r.entityName, r.establishmentId, r.source, ...geste]);
}

/**
 * Regroupe les lignes voisines qui disent la même chose, le même jour. La première du groupe est celle qu'on lit : la plus
 * récente, ou l'alerte de nouvel appareil s'il y en a une, qui ne doit pas se perdre derrière une connexion ordinaire.
 */
export function regrouper<T extends LigneJournal>(rows: T[], jour: (r: T) => string | null): Groupe<T>[] {
  const groupes: { cle: string; r: T; suite: T[] }[] = [];
  for (const r of rows) {
    const cle = signature(r, jour(r));
    const dernier = groupes.at(-1);
    if (dernier?.cle === cle) dernier.suite.push(r);
    else groupes.push({ cle, r, suite: [] });
  }
  return groupes.map(({ r, suite }) => {
    const lignes = [r, ...suite];
    const tete = lignes.find((x) => x.action === "auth.new_device") ?? r;
    return { r: tete, suite: lignes.filter((x) => x !== tete) };
  });
}
