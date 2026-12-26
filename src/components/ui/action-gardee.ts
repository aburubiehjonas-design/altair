"use client";
import { useActionState, useEffect, useRef } from "react";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import type { FormState } from "./action-form";
import { showToast } from "./toast";

/** Réponse d'un formulaire qui n'est plus à l'écran : le même message, en bas. */
const tell = (r: FormState) => showToast(r.message ?? "", r.status === "error" ? "erreur" : "ok");

/**
 * `useActionState` dont la réponse ne se perd pas : si le formulaire disparaît avec sa ligne (« Annuler » une demande), le
 * message partait avec lui et la personne ne savait pas si son geste avait compté.
 * Un refus aussi (« déjà signé », « déjà retirée ») : la ligne périmée s'effaçait sans un mot.
 * La page peut se mettre à jour juste avant ou juste après la réponse : les deux ordres sont couverts.
 */
export function useActionGardee(
  action: (s: FormState, f: FormData) => Promise<FormState>,
  options?: Parameters<typeof sansCoupure>[1],
) {
  const unseen = useRef<FormState | null>(null);
  const gone = useRef(false);
  const etat = useActionState(
    async (prev: FormState, f: FormData) => {
      const r = await sansCoupure(action, options)(prev, f);
      const said = r?.message ? r : null;
      if (said && gone.current) tell(said);
      else unseen.current = said;
      return r;
    },
    { status: "idle", message: null } as FormState,
  );
  const [s] = etat;
  useEffect(() => {
    unseen.current = null;
  }, [s]);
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
