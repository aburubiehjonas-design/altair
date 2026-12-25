/**
 * Listes et cases suivies par React (`value`, `checked`) après une remise à zéro du formulaire (audit 360° C07-019).
 * Le navigateur les ramène à leur valeur du chargement sans que React le sache : l'écran montrait l'ancien choix, et
 * l'enregistrement suivant l'écrivait. Elles reprennent ici la valeur que React affiche. Les textes n'ont pas ce défaut :
 * React tient leur valeur par défaut à jour.
 */
type Suivi = { value?: unknown; checked?: unknown; defaultValue?: unknown; defaultChecked?: unknown };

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

/** Valeur de départ donnée par la page ; undefined pour un champ suivi par React, caché ou sans valeur à remettre. */
function depart(e: Element): string | boolean | undefined {
  const s = suivi(e);
  const type = (e as HTMLInputElement).type;
  if (!s || /^(hidden|file|password|submit|button|image|select-multiple)$/.test(type)) return undefined;
  if (type === "checkbox" || type === "radio") return s.checked === undefined ? !!s.defaultChecked : undefined;
  return s.value === undefined ? String(s.defaultValue ?? "") : undefined;
}

/**
 * Lien vers la même page avec une autre adresse (autre restaurant, autre fiche, filtre retiré) : React garde les champs et
 * n'y remet ni les listes, ni les cases, ni un texte déjà modifié. Les données changeaient, le choix affiché restait
 * l'ancien, et l'envoi suivant partait avec lui (audit 360°, C11-085). Un champ dont la valeur de départ a changé la
 * reprend ; les autres gardent ce que la personne a commencé.
 */
export function suivreDeparts() {
  const connus = new WeakMap<Element, string | boolean>();
  const parcourir = (elements: Iterable<Element>, remettre: boolean) => {
    for (const e of elements) {
      const d = depart(e);
      if (d === undefined) continue;
      const avant = connus.get(e);
      connus.set(e, d);
      // Le champ en cours de frappe garde sa saisie (recherche qui change l'adresse à chaque lettre).
      if (!remettre || avant === undefined || avant === d || e === document.activeElement) continue;
      if (typeof d === "boolean") (e as HTMLInputElement).checked = d;
      else (e as HTMLInputElement).value = d;
      // Sans valeur de départ, une liste montre son premier choix, comme à l'ouverture de la page.
      if ((e as HTMLSelectElement).selectedIndex === -1) (e as HTMLSelectElement).selectedIndex = 0;
    }
  };
  return {
    noter: (elements: Iterable<Element>) => parcourir(elements, false),
    remettre: (elements: Iterable<Element>) => parcourir(elements, true),
  };
}
