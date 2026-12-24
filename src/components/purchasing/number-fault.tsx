"use client";
import { flushSync } from "react-dom";

/**
 * Saisie illisible dans une longue liste (appli Commande, tour 29). Avant, la barre du bas disait seulement « Une quantité est
 * invalide » et les boutons restaient gris : sur 200 produits, il fallait chercher lequel, parfois masqué par la recherche ou
 * un filtre. Le message nomme maintenant le produit, et « Corriger » amène au champ.
 *
 * La ligne porte `data-ligne={id}` et le champ fautif `aria-invalid`. `reveal` retire les filtres qui masquent la ligne.
 */
export function NumberFault({
  id,
  name,
  why,
  others,
  reveal,
}: {
  id: string;
  name: string;
  why: string;
  others: number;
  reveal?: () => void;
}) {
  const go = () => {
    // Dessiné tout de suite : le champ doit recevoir le doigt dans le même geste, sinon l'iPhone n'ouvre pas le clavier.
    if (reveal) flushSync(reveal);
    const line = document.querySelector(`[data-ligne="${CSS.escape(id)}"]`);
    const field = line?.querySelector<HTMLElement>("input[aria-invalid=true]");
    (field ?? line)?.scrollIntoView({ block: "center" });
    field?.focus({ preventScroll: true });
  };
  return (
    <div className="mb-2 flex items-center gap-2 text-xs text-danger" role="status" data-number-fault>
      <p className="min-w-0 flex-1">
        <span className="font-semibold">{name}</span> : {why}
        {others > 0 && ` (et ${others} autre${others > 1 ? "s" : ""})`}
      </p>
      <button
        type="button"
        onClick={go}
        className="h-11 shrink-0 px-2 font-semibold underline underline-offset-2 touch-manipulation"
      >
        Corriger
      </button>
    </div>
  );
}

/** Pourquoi ce nombre ne passe pas, en mots simples. */
export function numberFault(raw: string, what: "quantité" | "prix"): string {
  const v = raw.trim();
  if (!v) return what === "prix" ? "indiquez son prix, ou 0 s'il n'est pas connu." : "indiquez une quantité.";
  const said = `«\u00a0${v.length > 20 ? `${v.slice(0, 20)}…` : v}\u00a0»`;
  return what === "prix" ? `prix ${said} illisible (ex. 12,50).` : `quantité ${said} illisible (ex. 2,5).`;
}
