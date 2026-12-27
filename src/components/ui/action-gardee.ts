"use client";
import { useActionState, useEffect, useRef, type RefObject } from "react";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { inViewport, showToast } from "./toast";

type Reponse = { status: "idle" | "success" | "error"; message: string | null };

/** Réponse d'un formulaire qui n'est plus à l'écran : le même message, en bas. */
const tell = (r: Reponse) => showToast(r.message ?? "", r.status === "error" ? "erreur" : "ok");

/**
 * `useActionState` dont la réponse ne se perd pas : si le formulaire disparaît avec sa ligne (« Annuler » une demande), le
 * message partait avec lui et la personne ne savait pas si son geste avait compté.
 * Un refus aussi (« déjà signé », « déjà retirée ») : la ligne périmée s'effaçait sans un mot.
 * La page peut se mettre à jour juste avant ou juste après la réponse : les deux ordres sont couverts.
 * `vu` : l'endroit où le formulaire écrit sa réponse. Hors de l'écran, ou dans un volet qui vient de se refermer, le succès
 * est aussi dit en bas de l'écran (UX-22).
 */
export function useActionGardee<S extends Reponse>(
  action: (s: S, f: FormData) => Promise<S>,
  options?: Parameters<typeof sansCoupure>[1],
  vu?: RefObject<HTMLElement | null>,
) {
  const unseen = useRef<S | null>(null);
  const gone = useRef(false);
  const etat = useActionState(
    async (prev: S, f: FormData): Promise<S> => {
      const r = await sansCoupure(action, options)(prev as Awaited<S>, f);
      const said = r?.message ? r : null;
      if (said && gone.current) tell(said);
      else unseen.current = said;
      return r;
    },
    { status: "idle", message: null } as Awaited<S>,
  );
  const [s] = etat;
  useEffect(() => {
    unseen.current = null;
    if (vu && s.status === "success" && s.message && !inViewport(vu.current)) showToast(s.message);
  }, [s, vu]);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      if (unseen.current) tell(unseen.current);
      unseen.current = null;
    };
  }, []);
  return etat;
}
