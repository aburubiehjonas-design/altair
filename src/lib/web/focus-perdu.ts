const TOUCHABLES =
  "a[href], button, input:not([type=hidden]), select, textarea, summary, [tabindex]:not([tabindex='-1'])";
/** L'écran peut répondre tout de suite, ou après l'enregistrement. */
const REPRISES_MS = [60, 250, 700, 1_500, 3_000, 6_000];

const libre = (el: HTMLElement) =>
  el.isConnected && !el.matches(":disabled") && (el.checkVisibility?.({ visibilityProperty: true }) ?? true);
const touchables = (zone: Element) => [...zone.querySelectorAll<HTMLElement>(TOUCHABLES)];

/**
 * Se souvient de l'endroit d'un bouton, et rend où remettre le curseur une fois l'écran changé : le bouton lui-même s'il est
 * encore là, sinon ce qui a pris sa place dans le bloc le plus proche. `null` tant que le bouton est seulement grisé.
 */
export function reperer(bouton: HTMLElement): (dernier: boolean) => HTMLElement | null {
  const blocs: { bloc: Element; rang: number }[] = [];
  for (let bloc = bouton.parentElement; bloc && bloc !== document.body; bloc = bloc.parentElement) {
    blocs.push({ bloc, rang: touchables(bloc).indexOf(bouton) });
    if (bloc.matches("main, dialog")) break;
  }
  return (dernier) => {
    if (libre(bouton)) return bouton;
    if (bouton.isConnected && !dernier) return null;
    for (const { bloc, rang } of blocs) {
      if (!bloc.isConnected) continue;
      const liste = touchables(bloc);
      const cible = liste.slice(rang).find(libre) ?? liste.slice(0, rang).reverse().find(libre);
      if (cible) return cible;
    }
    return null;
  };
}

/**
 * Au clavier (C11-192) : un bouton qui disparaît ou se grise après Entrée laissait le curseur nulle part ; il fallait repartir
 * du haut de la page, et un lecteur d'écran perdait l'endroit. Rien ne bouge si la page a placé le curseur elle-même.
 */
export function ecouterFocusPerdu(): () => void {
  let reprises: ReturnType<typeof setTimeout>[] = [];
  const oublier = () => {
    reprises.forEach(clearTimeout);
    reprises = [];
  };
  const clic = (e: MouseEvent) => {
    oublier();
    // `detail` vaut 0 quand le clic vient du clavier : à la souris et au doigt, rien ne change.
    if (e.detail !== 0 || !e.isTrusted || !(e.target instanceof Element)) return;
    const bouton = e.target.closest("button");
    if (!bouton || document.activeElement !== bouton) return;
    const retrouver = reperer(bouton);
    const adresse = location.href;
    reprises = REPRISES_MS.map((ms, i) =>
      setTimeout(() => {
        const actif = document.activeElement;
        if (location.href !== adresse || (actif && actif !== document.body && actif !== bouton)) return oublier();
        if (actif === bouton && libre(bouton)) return;
        retrouver(i === REPRISES_MS.length - 1)?.focus({ preventScroll: true });
      }, ms),
    );
  };
  document.addEventListener("click", clic, true);
  document.addEventListener("pointerdown", oublier, true);
  return () => {
    oublier();
    document.removeEventListener("click", clic, true);
    document.removeEventListener("pointerdown", oublier, true);
  };
}
