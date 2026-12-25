"use client";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Tour 12 HACCP (v0.880) : comme `useActionState`, mais l'état s'affiche dès que l'envoi rend la main. Avec
 * `useActionState`, la réponse « gardé sur l'appareil » attendait la fin de la requête en suspens (même transition que
 * l'envoi au serveur) : le délai `avecDelai` ne se voyait pas. Une erreur (redirection après « Terminer ») remonte
 * comme avec `useActionState`.
 */
export function useEnvoiGarde<S>(
  fn: (prev: S, fd: FormData) => Promise<S>,
  initial: S,
): [S, (fd: FormData) => void, boolean] {
  const [s, setS] = useState(initial);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<{ e: unknown } | null>(null);
  const latest = useRef(fn);
  useEffect(() => {
    latest.current = fn;
  });
  const last = useRef(initial);
  const busy = useRef(false);
  const dispatch = useCallback((fd: FormData) => {
    if (busy.current) return;
    busy.current = true;
    // Hors de la transition de l'appelant (startTransition) : l'état n'attend pas la requête restée en suspens.
    window.setTimeout(() => {
      setPending(true);
      latest
        .current(last.current, fd)
        .then(
          (r) => {
            last.current = r;
            setS(r);
          },
          (e: unknown) => setFailure({ e }),
        )
        .finally(() => {
          busy.current = false;
          setPending(false);
        });
    }, 0);
  }, []);
  if (failure) throw failure.e;
  return [s, dispatch, pending];
}
