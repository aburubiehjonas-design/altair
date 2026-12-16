import { useState } from "react";

/**
 * Vrai pendant le rendu où `value` vient de changer (comparaison `Object.is`).
 * Remplace « useEffect + setState » pour remettre un état à zéro quand une
 * valeur change (ex. : vider un champ après un envoi réussi) : React le
 * recommande (« Adjusting some state when a prop changes »), sans rendu en trop.
 */
export function useChanged<T>(value: T): boolean {
  const [prev, setPrev] = useState(value);
  if (Object.is(prev, value)) return false;
  setPrev(value);
  return true;
}
