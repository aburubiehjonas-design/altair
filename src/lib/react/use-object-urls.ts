import { useEffect, useRef } from "react";

/**
 * Libère les aperçus de photos (`URL.createObjectURL`) qui ne sont plus affichés,
 * et tous ceux restants quand l'écran se ferme. L'écran se contente de retirer
 * l'aperçu de son état : plus de libération à la main dans chaque geste.
 */
export function useRevokeDropped(urls: readonly string[]): void {
  const prev = useRef<readonly string[]>([]);
  useEffect(() => {
    for (const u of prev.current) if (!urls.includes(u)) URL.revokeObjectURL(u);
    prev.current = urls;
  }, [urls]);
  useEffect(
    () => () => {
      for (const u of prev.current) URL.revokeObjectURL(u);
    },
    [],
  );
}
