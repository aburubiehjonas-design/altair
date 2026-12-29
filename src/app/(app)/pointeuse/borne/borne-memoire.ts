/** Ce que la borne garde sur la tablette : pointages en attente, refus et dernier tableau reçu. */

import { type Queued, type Refused } from "@/lib/team/borne";
import { type Board } from "./borne-commun";

export const QUEUE_KEY = "altair-pointeuse-file";
export const REFUSED_KEY = "altair-pointeuse-refus";
/** Dernier tableau reçu, gardé seulement sur une tablette appairée : la borne rallumée sans réseau n'est pas vide. */
export const BOARD_KEY = "altair-pointeuse-tableau";
export const RELOAD_KEY = "altair-pointeuse-version";

export function parseList<T>(raw: string | null): T[] {
  try {
    const v = JSON.parse(raw || "[]");
    return Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : [];
  } catch {
    return [];
  }
}

export function stored(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

/** Valeur trouvée à l'ouverture, lue une seule fois : une file de plusieurs jours pèse des millions de caractères. */
export function storedAtStart(key: string): () => string {
  let v: string | undefined;
  return () => (v ??= stored(key));
}

export const readQueue = () => parseList<Queued>(stored(QUEUE_KEY));

/** true si la file est bien gardée sur la tablette (audit ChatGPT PEO-01 : jamais « gardé » quand le stockage échoue). */
export function writeQueue(q: Queued[]): boolean {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(q));
    return true;
  } catch {
    // Mémoire de la tablette pleine : le pointage passe avant les signatures (jamais de pointage perdu).
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(q.map(({ signature: _s, ...rest }) => rest)));
      return true;
    } catch {
      return false;
    }
  }
}

/** false si la mémoire est pleine : la liste reste au moins affichée jusqu'au rechargement. */
export function writeRefused(list: Refused[]): boolean {
  try {
    localStorage.setItem(REFUSED_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

export function savedBoard(establishmentId: string): Board | null {
  try {
    const v = JSON.parse(stored(BOARD_KEY) || "null") as (Board & { establishmentId: string }) | null;
    return v?.establishmentId === establishmentId && Array.isArray(v.cards) ? v : null;
  } catch {
    return null;
  }
}
