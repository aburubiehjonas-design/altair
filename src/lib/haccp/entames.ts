/** Une étiquette d'entamé, de décongelé ou de préparation à surveiller. */
type Etiquette = {
  id: string;
  productLabel: string;
  productionName: string | null;
  usage: string;
  dlc: string;
  lotNumber: string | null;
  status: string;
};
export type EntameGroupe<S extends string> = {
  id: string;
  nom: string;
  usage: string;
  dlc: string;
  status: S;
  /** Nombre d'étiquettes réunies. */
  nombre: number;
  /** Toutes les étiquettes réunies : « Fini » ou « Jeté » les solde ensemble (tour 167). */
  ids: string[];
  /** Numéros de lot différents, dans l'ordre reçu. */
  lots: string[];
};

/**
 * Dix étiquettes du même produit à la même date tiennent sur une ligne, avec leurs lots : l'équipe cherche un produit dans
 * le frigo, pas dix fois le même. L'ordre reçu (DLC la plus ancienne d'abord) est gardé.
 */
export function regrouperEntames<S extends string>(list: readonly (Etiquette & { status: S })[]): EntameGroupe<S>[] {
  const groupes = new Map<string, EntameGroupe<S>>();
  for (const o of list) {
    const nom = o.productionName ?? o.productLabel;
    const cle = JSON.stringify([nom.trim().toLowerCase(), o.usage, o.dlc]);
    const g: EntameGroupe<S> = groupes.get(cle) ?? {
      id: o.id,
      nom,
      usage: o.usage,
      dlc: o.dlc,
      status: o.status,
      nombre: 0,
      ids: [],
      lots: [],
    };
    g.nombre += 1;
    g.ids.push(o.id);
    if (o.lotNumber && !g.lots.includes(o.lotNumber)) g.lots.push(o.lotNumber);
    groupes.set(cle, g);
  }
  return [...groupes.values()];
}
