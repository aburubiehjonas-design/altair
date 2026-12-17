import { useLayoutEffect, useRef, type RefObject } from "react";

/**
 * Référence toujours à jour sur la dernière valeur (fonction de rappel, document en cours),
 * pour les gestionnaires d'événements et minuteries installés une seule fois.
 * Mise à jour après l'affichage, jamais pendant (règle React : pas d'écriture de ref au rendu).
 */
export function useLatest<T>(value: T): RefObject<T> {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}
