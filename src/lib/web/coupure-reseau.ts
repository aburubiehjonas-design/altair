import { formulaireRefuse } from "@/lib/web/poids-envoi";
import { SAISIE_A_REMETTRE } from "@/lib/web/saisie-gardee";

/**
 * Coupure de réseau pendant un envoi (cave, cuisine, 4G faible) : la saisie reste à l'écran avec un message, au lieu de la
 * page d'erreur qui la faisait perdre (audit IA.LTAIR du 23/12/2026).
 */
export const MESSAGE_COUPURE = "Pas de connexion : votre saisie est gardée. Vérifiez le réseau, puis réessayez.";

/** Le réseau marche, mais ALTAIR redémarre (mise en ligne) : vérifier le Wi-Fi ne servirait à rien. */
export const MESSAGE_MUET = "ALTAIR n'a pas répondu : votre saisie est gardée. Réessayez dans une minute.";

/**
 * Page d'attente du serveur (502, 504) reçue à la place de la réponse, le temps d'une mise en ligne. La saisie finissait sur
 * un écran d'erreur, perdue (appli HACCP, tour 13). Une vraie erreur d'ALTAIR porte un `digest` : elle n'est pas concernée.
 */
const serveurMuet = (e: unknown): boolean =>
  e instanceof Error && !("digest" in e) && /^An unexpected response was received from the server\.?$/i.test(e.message);
/** L'envoi n'a pas atteint ALTAIR : la page peut tout garder, y compris le mot de passe tapé. */
export const estMessageCoupure = (m: string | null | undefined) => m === MESSAGE_COUPURE || m === MESSAGE_MUET;
const messageCoupure = (e: unknown) => (serveurMuet(e) ? MESSAGE_MUET : MESSAGE_COUPURE);

/** Événement : le serveur a répondu à un formulaire qui porte `<OpenedSince />` ; `detail` est la durée envoyée. */
export const REPONSE_RECUE = "altair:reponse-recue";
function annoncerReponse(f: FormData) {
  const ouvert = f.get("ouvertDepuis");
  if (typeof ouvert === "string" && typeof window !== "undefined")
    window.dispatchEvent(new CustomEvent(REPONSE_RECUE, { detail: ouvert }));
}

/** Requête qui n'a pas abouti : texte de l'erreur selon Chrome, Safari et Firefox, ou serveur qui redémarre. */
export function estCoupureReseau(e: unknown): boolean {
  return (
    serveurMuet(e) ||
    (e instanceof TypeError &&
      /^(Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.?|The network connection was lost\.?|The Internet connection appears to be offline\.?)$/i.test(
        e.message,
      ))
  );
}

/**
 * React vide un formulaire après chaque envoi, même refusé (sauf avec `useKeptSubmit`) : le message disait « votre saisie est
 * gardée » sur des champs vides (tour 38). `KeepInput` remet les champs, sans second message.
 */
function garder<S>(etat: S): S {
  if (typeof window !== "undefined")
    window.dispatchEvent(new CustomEvent(SAISIE_A_REMETTRE, { cancelable: true, detail: "discret" }));
  return etat;
}

/**
 * Enveloppe une action de formulaire : une coupure devient un message, toute autre erreur (et les redirections) passe.
 * `{ uneFois: true }` (création, envoi d'e-mail) : joint une clé d'envoi `CLE_ENVOI` que le serveur lit avec
 * `uneSeuleFois` (src/lib/web/une-seule-fois.ts). Même saisie renvoyée après une coupure, ou envoyée deux fois de suite
 * (double toucher sur un téléphone lent) : même clé, l'action ne s'exécute qu'une fois (audit du 23/12, chantier 5).
 * `attente` : passé ce délai (ms), un envoi resté en suspens devient une coupure (voir `avecDelai`) ; toujours avec `uneFois`.
 */
export const sansCoupure =
  <S extends { status: string; message: string | null }>(
    action: (s: S, f: FormData) => Promise<S>,
    options?: { uneFois?: boolean; attente?: (f: FormData) => number },
  ) =>
  async (s: S, f: FormData): Promise<S> => {
    const refus = formulaireRefuse(f);
    if (refus) return garder({ ...s, status: "error", message: refus });
    const cle = options?.uneFois ? cleEnvoi(f) : null;
    try {
      const envoi = action(s, f);
      const r = await (options?.attente ? avecDelai(envoi, options.attente(f)) : envoi);
      if (cle) finEnvoi(cle, false);
      annoncerReponse(f);
      return r?.status === "error" ? garder(r) : r;
    } catch (e) {
      if (estCoupureReseau(e)) {
        if (cle) finEnvoi(cle, true);
        return garder({ ...s, status: "error", message: messageCoupure(e) });
      }
      if (cle) finEnvoi(cle, false);
      throw e;
    }
  };

/** Nom du champ caché qui porte la clé d'envoi (lu par `uneSeuleFois`). */
export const CLE_ENVOI = "_envoi";
/**
 * Champ caché qui nomme un champ à laisser hors de la signature : un code à usage unique change à chaque essai, et la même
 * saisie renvoyée avec un code neuf passait pour une autre (C14-043).
 */
export const HORS_SIGNATURE = "_hors_signature";
/** Après un envoi abouti, la même saisie renvoyée dans ce délai garde sa clé (deuxième toucher mis en file par React). */
const GARDE_APRES_ENVOI_MS = 10_000;
let dernier: { sig: string; cle: string; jusqua: number } | null = null;

/** Signature de la saisie : mêmes champs, mêmes valeurs (un fichier par son nom, sa taille et sa date). */
export function signatureSaisie(f: FormData): string {
  const parts: string[] = [];
  const hors = new Set(f.getAll(HORS_SIGNATURE));
  for (const [k, v] of f.entries()) {
    if (k === CLE_ENVOI || k.startsWith("$ACTION") || hors.has(k)) continue;
    // Champ de fichier laissé vide : le navigateur le date de l'instant de l'envoi, la clé changeait à chaque essai et un
    // renvoi après coupure était enregistré deux fois (appli HACCP, tour 4).
    parts.push(`${k}=${typeof v === "string" ? v : v.size ? `${v.name}:${v.size}:${v.lastModified}` : v.name}`);
  }
  return parts.join("\u0001");
}

function cleEnvoi(f: FormData): string {
  const sig = signatureSaisie(f);
  const now = Date.now();
  if (!dernier || dernier.sig !== sig || dernier.jusqua < now) {
    dernier = { sig, cle: crypto.randomUUID(), jusqua: Number.POSITIVE_INFINITY };
  }
  f.set(CLE_ENVOI, dernier.cle);
  return dernier.cle;
}

/** Coupure : la clé reste pour le prochain essai. Réponse reçue : elle reste encore un court instant, puis expire. */
function finEnvoi(cle: string, coupure: boolean) {
  if (!dernier || dernier.cle !== cle) return;
  dernier.jusqua = coupure ? Number.POSITIVE_INFINITY : Date.now() + GARDE_APRES_ENVOI_MS;
}

/**
 * Wi-Fi affiché mais sans internet : la requête reste en suspens plusieurs minutes, sans erreur. Passé `ms`, on la traite
 * comme une coupure. L'envoi peut tout de même aboutir plus tard : à réserver aux envois dont le serveur écarte les
 * doublons (pointages) et aux simples lectures.
 */
export function avecDelai<R>(envoi: Promise<R>, ms: number): Promise<R> {
  return new Promise<R>((ok, ko) => {
    const t = setTimeout(() => ko(new TypeError("The network connection was lost.")), ms);
    envoi.then(ok, ko).finally(() => clearTimeout(t));
  });
}

/** Même garde pour un geste sans formulaire (glisser un shift, valider des heures) : rien n'a changé, il suffit de refaire. */
export const GESTE_COUPURE = "Pas de connexion : rien n'a été changé. Vérifiez le réseau, puis recommencez.";
export const gesteSansCoupure = <R extends { ok: boolean }>(envoi: Promise<R>) =>
  envoi.catch((e: unknown): { ok: false; message: string } => {
    if (estCoupureReseau(e)) return { ok: false, message: GESTE_COUPURE };
    throw e;
  });

/**
 * Même garde pour une action qui renvoie son propre type d'erreur (`{ ok: false, error }`, `{ status: "error" }`…) :
 * une coupure rend `siCoupure`, la saisie reste à l'écran (audit Achats du 23/12, signalé par le chantier RH).
 */
export const envoiSansCoupure = <R>(envoi: Promise<R>, siCoupure: R): Promise<R> =>
  envoi.catch((e: unknown) => {
    if (estCoupureReseau(e)) return siCoupure;
    throw e;
  });

/**
 * Même garde pour les formulaires publics (connexion, inscription, mot de passe) dont l'état porte `error` au lieu de
 * `status` / `message`. `garde` remet dans l'état ce que la page réaffiche (l'e-mail tapé sur la connexion).
 */
export const sansCoupureErreur =
  <S extends { error: string | null }>(action: (s: S, f: FormData) => Promise<S>, garde?: (s: S, f: FormData) => S) =>
  async (s: S, f: FormData): Promise<S> => {
    const refus = formulaireRefuse(f);
    if (refus) return { ...(garde ? garde(s, f) : s), error: refus };
    try {
      return await action(s, f);
    } catch (e) {
      if (estCoupureReseau(e)) return { ...(garde ? garde(s, f) : s), error: messageCoupure(e) };
      throw e;
    }
  };

/** Pages où ALTAIR renvoie quand il n'a rien enregistré : session expirée, droit retiré, tablette retirée. */
const RENVOI_SANS_ENVOI = /^\/(?:login|acces-refuse|sans-organisation|tablette|profil)?(?:[?#]|$)/;

/**
 * Redirection demandée par une action serveur : l'envoi a réussi. Un renvoi vers la connexion n'en est pas un : la réception
 * ou le comptage gardé sur l'appareil était effacé sans avoir été enregistré (audit 360°, chantier 13, tour 35).
 */
export const isRedirect = (e: unknown): boolean => {
  const digest = e && typeof e === "object" ? String((e as { digest?: unknown }).digest ?? "") : "";
  if (!digest.startsWith("NEXT_REDIRECT")) return false;
  // « NEXT_REDIRECT;push;/adresse;303; » ; l'adresse peut contenir un point-virgule.
  return !RENVOI_SANS_ENVOI.test(digest.split(";").slice(2, -2).join(";"));
};
