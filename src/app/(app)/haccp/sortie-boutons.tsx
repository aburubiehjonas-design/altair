"use client";
import { useActionGardee } from "@/components/ui/action-gardee";
import { messageBouton } from "@/lib/web/coupure-reseau";
import { noterSortieAction, retirerSortieAction } from "./actions";

const BOUTON =
  "h-11 rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs touch-manipulation hover:border-border-strong hover:bg-surface-2 disabled:opacity-50";

/**
 * « Fini » / « Jeté » (tour 167) : un geste, sans confirmation, puisqu'il se reprend. La ligne disparaît avec le bouton : la
 * réponse est dite en bas de l'écran.
 */
export function SortieBoutons({ ids, quoi }: { ids: readonly string[]; quoi: string }) {
  const [s, action, envoi] = useActionGardee(noterSortieAction);
  // Plusieurs étiquettes d'un coup : le bouton le dit, un seul bac fini se note depuis ses étiquettes.
  const [fini, jete] = ids.length > 1 ? ["Tout fini", "Tout jeté"] : ["Fini", "Jeté"];
  return (
    <form action={action} className="flex flex-wrap items-center justify-end gap-2" data-sortie>
      <input type="hidden" name="ids" value={ids.join(",")} />
      <button name="kind" value="fini" disabled={envoi} aria-label={`${fini} : ${quoi}`} className={BOUTON}>
        {fini}
      </button>
      <button name="kind" value="jete" disabled={envoi} aria-label={`${jete} : ${quoi}`} className={BOUTON}>
        {jete}
      </button>
      {s.status === "error" && (
        <p role="alert" className="basis-full text-right text-xs text-danger">
          {messageBouton(s.message)}
        </p>
      )}
    </form>
  );
}

/** Noté par erreur : le produit revient dans la liste à vérifier. */
export function RemettreBouton({ id, quoi }: { id: string; quoi: string }) {
  const [s, action, envoi] = useActionGardee(retirerSortieAction);
  return (
    <form action={action} data-remettre>
      <input type="hidden" name="id" value={id} />
      <button
        disabled={envoi}
        aria-label={`Remettre : ${quoi}`}
        className="inline-flex min-h-11 min-w-11 items-center justify-end text-xs text-muted touch-manipulation hover:text-accent disabled:opacity-50"
      >
        Remettre
      </button>
      {s.status === "error" && (
        <p role="alert" className="text-xs text-danger">
          {messageBouton(s.message)}
        </p>
      )}
    </form>
  );
}
