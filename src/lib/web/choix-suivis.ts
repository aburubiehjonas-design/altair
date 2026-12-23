/**
 * Listes et cases suivies par React (`value`, `checked`) après une remise à zéro du formulaire (audit 360° C07-019).
 * Le navigateur les ramène à leur valeur du chargement sans que React le sache : l'écran montrait l'ancien choix, et
 * l'enregistrement suivant l'écrivait. Elles reprennent ici la valeur que React affiche. Les textes n'ont pas ce défaut :
 * React tient leur valeur par défaut à jour.
 */
type Suivi = { value?: unknown; checked?: unknown };

/** Propriétés données par React à un élément ; null si la page n'est pas (ou plus) suivie par React. */
function suivi(e: Element): Suivi | null {
  const key = Object.keys(e).find((k) => k.startsWith("__reactProps$"));
  return key ? (e as unknown as Record<string, Suivi>)[key]! : null;
}

export function remettreChoixSuivis(elements: Iterable<Element>): void {
  for (const e of elements) {
    if (e.tagName === "SELECT") {
      const select = e as HTMLSelectElement;
      const value = suivi(e)?.value;
      if (value === undefined || value === null || select.multiple) continue;
      if (select.value !== String(value)) select.value = String(value);
    } else if (e.tagName === "INPUT") {
      const input = e as HTMLInputElement;
      if (input.type !== "checkbox" && input.type !== "radio") continue;
      const checked = suivi(e)?.checked;
      if (typeof checked === "boolean" && input.checked !== checked) input.checked = checked;
    }
  }
}
