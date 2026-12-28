/**
 * Mêmes données relues, même objet rendu (C10-098). L'accueil, Mon argent et la trésorerie relisent à chaque ouverture les
 * données du résultat estimé, puis refont tout le calcul alors que rien n'a changé. Les données sont toujours relues ; elles
 * sont ensuite comparées EN ENTIER à la lecture précédente : identiques, on rend l'objet déjà connu, et les calculs gardés
 * avec lui (`WeakMap`) resservent. La moindre différence donne un nouvel objet, donc un nouveau calcul : jamais de chiffre
 * ancien. Une nouvelle heure refait aussi le calcul : un calcul qui dépend du jour change bien de jour à minuit, et l'heure
 * « Calculé le » du détail d'un chiffre reste vraie, vieille d'une heure au plus.
 *
 * Une lecture figée (`LectureGardee`) se compare par son identité : elle est refaite dès que ses lignes changent.
 */
import { createHash } from "node:crypto";
import { figer } from "@/lib/cache/empreinte";

const numeros = new WeakMap<object, number>();
let dernier = 0;
const numeroDe = (o: object) => {
  let n = numeros.get(o);
  if (!n) numeros.set(o, (n = ++dernier));
  return n;
};

class NonComparable extends Error {}

/** Contenu exact d'une lecture ; null si elle contient un objet qu'on ne sait pas comparer (alors, rien n'est gardé). */
export function contenuDe(valeur: unknown): string | null {
  try {
    return JSON.stringify(valeur, (_cle, v: unknown) => {
      if (v === undefined) return { "\u0000": "absent" };
      if (typeof v === "number" && !Number.isFinite(v)) return { "\u0000": String(v) };
      if (!v || typeof v !== "object") return v;
      if (Object.isFrozen(v)) return { "\u0000": numeroDe(v) };
      if (v instanceof Map) return { "\u0000": "map", v: [...v] };
      if (v instanceof Set) return { "\u0000": "set", v: [...v] };
      const type = Object.getPrototypeOf(v) as unknown;
      if (Array.isArray(v) || type === Object.prototype || type === null) return v;
      throw new NonComparable();
    });
  } catch (e) {
    if (e instanceof NonComparable) return null;
    throw e;
  }
}

export class MemesEntrees<V extends object> {
  private readonly map = new Map<string, { empreinte: string; valeur: V; poids: number }>();
  private total = 0;
  /** `max` : taille totale des contenus gardés, en caractères ; au-delà, les plus anciennement servis sortent. */
  constructor(private readonly max: number) {}

  /** `cle` : la demande (organisation, établissements, période…). Rend `valeur`, ou l'objet identique déjà rendu. */
  rendre(cle: string, valeur: V, maintenant = new Date()): V {
    const contenu = contenuDe(valeur);
    const vu = this.map.get(cle);
    if (vu) this.retirer(cle);
    if (contenu === null) return valeur;
    const empreinte = createHash("sha256")
      .update(maintenant.toISOString().slice(0, 13))
      .update(contenu)
      .digest("base64");
    const garde = vu?.empreinte === empreinte ? vu : { empreinte, valeur, poids: contenu.length };
    this.map.set(cle, garde);
    this.total += garde.poids;
    for (const k of this.map.keys()) {
      if (this.total <= this.max) break;
      this.retirer(k);
    }
    return garde.valeur;
  }

  get size(): number {
    return this.map.size;
  }

  private retirer(cle: string) {
    this.total -= this.map.get(cle)?.poids ?? 0;
    this.map.delete(cle);
  }
}

/**
 * Calculs faits sur une lecture, gardés avec elle : ils disparaissent quand la lecture change. `cle` nomme tout le reste du
 * calcul (période, établissements, taux…). Le résultat est partagé entre les pages : il est figé.
 */
export class CalculsGardes<T> {
  private readonly parLecture = new WeakMap<object, Map<string, { v: T }>>();
  /** `max` : calculs gardés par lecture ; au-delà, ils sont refaits. */
  constructor(private readonly max: number) {}

  lire(lecture: object, cle: string, calculer: () => T): T {
    const deja = this.parLecture.get(lecture)?.get(cle);
    return deja ? deja.v : this.garder(lecture, cle, calculer());
  }

  /** Le même, pour un calcul long qui rend la main au serveur entre deux étapes. Un calcul en erreur n'est pas gardé. */
  async lireLong(lecture: object, cle: string, calculer: () => Promise<T>): Promise<T> {
    const deja = this.parLecture.get(lecture)?.get(cle);
    return deja ? deja.v : this.garder(lecture, cle, await calculer());
  }

  private garder(lecture: object, cle: string, calcul: T): T {
    let faits = this.parLecture.get(lecture);
    if (!faits) this.parLecture.set(lecture, (faits = new Map()));
    const v = figer(calcul);
    if (faits.size >= this.max) faits.clear();
    faits.set(cle, { v });
    return v;
  }
}
