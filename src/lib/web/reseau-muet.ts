import { hideToast, showToast } from "@/components/ui/toast";
import { reseauJoignable } from "@/lib/web/reseau-joignable";

/**
 * Wi-Fi affiché mais sans internet : une demande reste sans réponse et sans erreur, jusqu'à cinq minutes selon le navigateur.
 * Le bouton tournait (« Enregistrement… ») sans rien expliquer, et un lien touché ne faisait rien (audit 360°, C11-082).
 * Passé `ATTENTE_MS`, si le geste n'a toujours pas de réponse et qu'ALTAIR ne répond pas, la page le dit. Un traitement
 * simplement long (PDF, import) n'affiche rien : ALTAIR répond.
 */
export const ATTENTE_MS = 10_000;
/** Après les écrans qui gardent la saisie sur l'appareil (15 s) : ils ont leur propre message. */
const PREUVE_MS = 6_000;
const ENTRE_DEUX_MS = 5_000;
/** Le navigateur a abandonné depuis longtemps : le formulaire a dit lui-même ce qui s'est passé. */
const FIN_MS = 6 * 60_000;

export const PHRASES = {
  formulaire:
    "ALTAIR ne répond plus : vérifiez le Wi-Fi. Votre saisie est toujours à l'écran, gardez cette page ouverte.",
  geste: "ALTAIR ne répond plus : vérifiez le Wi-Fi et gardez cette page ouverte. Votre geste attend une réponse.",
  lien: "ALTAIR ne répond plus : vérifiez le Wi-Fi, puis touchez de nouveau le lien.",
} as const;

type Outils = {
  /** Le geste attend encore sa réponse. */
  enCours: () => boolean;
  joignable: () => Promise<boolean>;
  montrer: () => number;
  cacher: (id: number) => void;
  fin?: () => void;
};

/** Suit un geste jusqu'à sa réponse. Un seul message par geste : fermé par la personne, il ne revient pas. */
export function suivreGeste({ enCours, joignable, montrer, cacher, fin }: Outils): () => void {
  let message: number | null = null;
  let arrete = false;
  const depart = Date.now();
  const stop = () => {
    arrete = true;
    clearTimeout(t);
    if (message !== null) cacher(message);
    message = null;
    fin?.();
  };
  const verifier = async () => {
    if (!enCours() || Date.now() - depart > FIN_MS) return stop();
    const repond = await joignable();
    if (arrete) return;
    // ALTAIR répond : la demande est seulement longue, ou le réseau vient de revenir.
    if (repond || !enCours()) return stop();
    message ??= montrer();
    t = setTimeout(() => void verifier(), ENTRE_DEUX_MS);
  };
  let t = setTimeout(() => void verifier(), ATTENTE_MS);
  return stop;
}

const ENVOIS = "button:not([type=button]):not([type=reset]),input[type=submit]";
type Bouton = HTMLButtonElement | HTMLInputElement;

/** Écoute les envois, les boutons et les liens de toute la page. */
export function ecouterReseauMuet(): () => void {
  const suivis = new Set<() => void>();
  const suivre = (enCours: () => boolean, phrase: string) => {
    const stop = suivreGeste({
      enCours,
      joignable: () => reseauJoignable(PREUVE_MS),
      montrer: () => showToast(phrase, "erreur", FIN_MS),
      cacher: hideToast,
      fin: () => suivis.delete(stop),
    });
    suivis.add(stop);
  };
  /** Un bouton utilisable au moment du geste et désactivé depuis attend sa réponse. */
  const bloque = (xs: Bouton[]) => () => xs.some((x) => x.isConnected && x.disabled);
  const envoi = (e: Event) => {
    const f = e.target;
    if (!(f instanceof HTMLFormElement) || f.method === "dialog") return;
    const boutons = [...f.querySelectorAll<Bouton>(ENVOIS)].filter((b) => !b.disabled);
    const par = (e as SubmitEvent).submitter;
    if (par instanceof HTMLButtonElement && !boutons.includes(par)) boutons.push(par);
    suivre(() => f.isConnected && (f.ariaBusy === "true" || bloque(boutons)()), PHRASES.formulaire);
  };
  // Avant React : le bouton n'est pas encore désactivé par le geste.
  const bouton = (e: Event) => {
    const el = e.target instanceof Element ? e.target.closest("button") : null;
    // Un bouton d'envoi est suivi par son formulaire.
    if (!el || el.disabled || (el.form && el.type === "submit")) return;
    suivre(bloque([el]), PHRASES.geste);
  };
  // Après React : `defaultPrevented` dit qu'un lien est ouvert par Next, et non par le navigateur.
  const lien = (e: MouseEvent) => {
    const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
    if (!(a instanceof HTMLAnchorElement) || !e.defaultPrevented || a.dataset.helpTrigger) return;
    const ici = window.location.href;
    const vers = new URL(a.href, ici);
    if (vers.origin !== window.location.origin || vers.href.split("#")[0] === ici.split("#")[0]) return;
    suivre(() => window.location.href === ici, PHRASES.lien);
  };
  document.addEventListener("submit", envoi, true);
  document.addEventListener("click", bouton, true);
  document.addEventListener("click", lien);
  return () => {
    for (const stop of [...suivis]) stop();
    document.removeEventListener("submit", envoi, true);
    document.removeEventListener("click", bouton, true);
    document.removeEventListener("click", lien);
  };
}
