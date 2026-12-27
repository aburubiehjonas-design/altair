"use client";
import { useActionState, useCallback, useEffect, useRef, type RefObject } from "react";
import { useEnvoiGarde } from "@/lib/react/use-envoi-garde";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { inViewport, showToast } from "./toast";

type Reponse = { status: "idle" | "success" | "error"; message: string | null };

/** Réponse d'un formulaire qui n'est plus à l'écran : le même message, en bas. */
const tell = (r: Reponse) => showToast(r.message ?? "", r.status === "error" ? "erreur" : "ok");

/** Suit si la réponse a été vue : `note` à son arrivée, `lue` quand le formulaire l'affiche, dite en bas s'il a disparu. */
function useReponseVue<S extends Reponse>() {
  const unseen = useRef<S | null>(null);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      if (unseen.current) tell(unseen.current);
      unseen.current = null;
    };
  }, []);
  const note = useCallback((r: S) => {
    const said = r?.message ? r : null;
    if (said && gone.current) tell(said);
    else unseen.current = said;
  }, []);
  const lue = useCallback(() => {
    unseen.current = null;
  }, []);
  return { note, lue };
}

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
  const { note, lue } = useReponseVue<S>();
  const etat = useActionState(
    async (prev: S, f: FormData): Promise<S> => {
      const r = await sansCoupure(action, options)(prev as Awaited<S>, f);
      note(r);
      return r;
    },
    { status: "idle", message: null } as Awaited<S>,
  );
  const [s] = etat;
  useEffect(() => {
    lue();
    if (vu && s.status === "success" && s.message && !inViewport(vu.current)) showToast(s.message);
  }, [s, vu, lue]);
  return etat;
}

/** La même garde pour `useEnvoiGarde` (gestes de cuisine, dont la réponse n'attend pas une requête en suspens). */
export function useEnvoiGardee<S extends Reponse>(fn: (prev: S, f: FormData) => Promise<S>, initial: S) {
  const { note, lue } = useReponseVue<S>();
  const etat = useEnvoiGarde(async (prev: S, f: FormData) => {
    const r = await fn(prev, f);
    note(r);
    return r;
  }, initial);
  const [s] = etat;
  useEffect(lue, [s, lue]);
  return etat;
}
