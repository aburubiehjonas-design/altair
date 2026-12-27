/**
 * Ce que la personne tape ou envoie avant l'arrivée de la garde des saisies (`garde-saisie.tsx`, chargée après l'écran) :
 * noté ici, relu par elle dès qu'elle est là. Seuls les événements sont gardés, en mémoire, jamais le texte à part.
 */
type Geste = { e: Event; path: string; bouton?: string };
let gestes: Geste[] = [];

/** Texte du bouton d'envoi, qui aide à reconnaître le formulaire plus tard. */
export const boutonDe = (form: HTMLFormElement) =>
  form.querySelector('button[type="submit"], button:not([type])')?.textContent?.trim() ?? "";

const formulaireDe = (e: Event) => (e.target as HTMLInputElement | null)?.form ?? e.target;

export function ecouterPremiersGestes(): () => void {
  gestes = [];
  const noter = (e: Event) => {
    const d = gestes.at(-1);
    // Une frappe de plus dans le même formulaire n'apprend rien : le texte est lu dans le formulaire.
    if (d?.e.type === e.type && d.path === location.pathname && formulaireDe(d.e) === formulaireDe(e)) return;
    // Lu à l'instant de l'envoi : aussitôt après, le bouton dit « Envoi… » et le formulaire ne serait plus reconnu.
    const bouton = e.type === "submit" ? boutonDe(e.target as HTMLFormElement) : undefined;
    gestes.push({ e, path: location.pathname, bouton });
  };
  document.addEventListener("input", noter, true);
  document.addEventListener("submit", noter, true);
  return () => {
    document.removeEventListener("input", noter, true);
    document.removeEventListener("submit", noter, true);
  };
}

/** Gestes faits sur la page encore ouverte, dans l'ordre. */
export const premiersGestes = (): Geste[] => gestes.filter((g) => g.path === location.pathname);

const attentes: (() => void)[] = [];

/** La garde des saisies a relu ces gestes : elle écoute désormais elle-même. */
export function oublierPremiersGestes(): void {
  gestes = [];
  for (const suite of attentes.splice(0)) suite();
}

/** Une saisie commencée attend encore la garde : `suite` part dès son arrivée, au plus tard après `max` ms. */
export function apresLaGarde(suite: () => void, max = 3_000): void {
  if (!premiersGestes().length) return suite();
  let fait = false;
  const partir = () => {
    if (fait) return;
    fait = true;
    suite();
  };
  // Après le montage : l'écoute de « garder la saisie » est posée juste après la relecture des gestes.
  attentes.push(() => setTimeout(partir, 0));
  setTimeout(partir, max);
}
