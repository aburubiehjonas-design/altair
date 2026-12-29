import { formulaireRefuse } from "@/lib/web/poids-envoi";
import { SAISIE_A_REMETTRE } from "@/lib/web/saisie-signaux";

/**
 * Coupure de réseau pendant un envoi (cave, cuisine, 4G faible) : la saisie reste à l'écran avec un message, au lieu de la
 * page d'erreur qui la faisait perdre (audit IA.LTAIR du 23/12/2026).
 */
export const MESSAGE_COUPURE = "Pas de connexion : votre saisie est gardée. Vérifiez le réseau, puis réessayez.";

const DEJA_FAIT = "vérifiez si c'est déjà fait. Sinon, réessayez dans une minute.";
/** Le réseau marche, mais ALTAIR redémarre (mise en ligne) : vérifier le Wi-Fi ne servirait à rien. */
const versionMuette = (texte: string) =>
  texte
    .replace(/^Pas de connexion/, "ALTAIR n'a pas répondu")
    // La panne peut suivre l'enregistrement de peu : « rien n'a été changé » serait faux (relecture de la PR 2935).
    .replace(/(rien n'a été [^.]+|l'envoi n'a pas abouti)\. Vérifiez le réseau, puis .*$/, DEJA_FAIT)
    .replace(/Vérifiez le réseau, puis .*$/, "Réessayez dans une minute.");
export const MESSAGE_MUET = versionMuette(MESSAGE_COUPURE);

/**
 * Page d'attente du serveur (502, 504) reçue à la place de la réponse, le temps d'une mise en ligne. La saisie finissait sur
 * un écran d'erreur, perdue (appli HACCP, tour 13). Une vraie erreur d'ALTAIR porte un `digest` : elle n'est pas concernée.
 */
export const serveurMuet = (e: unknown): boolean =>
  e instanceof Error && !("digest" in e) && /^An unexpected response was received from the server\.?$/i.test(e.message);
/**
 * ALTAIR a répondu par une vraie panne (sa base ne répond plus, par exemple) : Next donne alors un `digest` en chiffres. Une
 * redirection (`NEXT_…`) ou un refus d'accès (`ALTAIR_REFUS_…`) n'en est pas une (appli HACCP, tour 218).
 */
export const serveurEnPanne = (e: unknown): boolean =>
  /^\d+(@|$)/.test(String((e as { digest?: unknown } | null)?.digest ?? ""));
/** Fichier (PDF, export) demandé depuis une appli des stores. */
export const FICHIER_COUPURE = "Pas de connexion : le fichier ne s'est pas ouvert. Vérifiez le réseau, puis réessayez.";
/** Le bon texte pour cette erreur : `texte` (« Pas de connexion… ») tel quel, ou sa version « ALTAIR n'a pas répondu ». */
export const selonPanne = (e: unknown, texte: string) =>
  serveurMuet(e) || serveurEnPanne(e) ? versionMuette(texte) : texte;

/** Envoi perdu par une page sans message à elle (bouton seul) : même distinction entre le réseau et ALTAIR qui redémarre. */
export const ENVOI_COUPURE = "Pas de connexion : l'envoi n'a pas abouti. Vérifiez le réseau, puis réessayez.";
export const ENVOI_MUET = versionMuette(ENVOI_COUPURE);

/**
 * Un tableau corrigé puis renvoyé sans être rechoisi : le navigateur refuse de lire la version changée et annonce la même
 * erreur qu'une coupure. « Pas de connexion, réessayez » tournait alors en rond (C12-288). À n'appeler qu'après cette erreur.
 */
export async function fichierChange(valeurs: Iterable<unknown>): Promise<string | null> {
  for (const v of valeurs) {
    if (!(v instanceof File) || !v.size) continue;
    try {
      await v.slice(0, 1).arrayBuffer();
    } catch {
      return `« ${v.name} » a été modifié ou déplacé depuis que vous l'avez choisi : choisissez-le de nouveau.`;
    }
  }
  return null;
}

/** Événement : le serveur a répondu à un formulaire qui porte `<OpenedSince />` ; `detail` est la durée envoyée. */
export const REPONSE_RECUE = "altair:reponse-recue";
function annoncerReponse(f: FormData) {
  const ouvert = f.get("ouvertDepuis");
  if (typeof ouvert === "string" && typeof window !== "undefined")
    window.dispatchEvent(new CustomEvent(REPONSE_RECUE, { detail: ouvert }));
}

/** Événement : réponse d'un formulaire, gardée si la page se recharge aussitôt (`src/lib/web/reponse-rechargee.ts`). */
export const REPONSE_FORMULAIRE = "altair:reponse-formulaire";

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
 * L'envoi n'a pas abouti, réseau ou panne d'ALTAIR : la page garde tout et propose de réessayer. Une panne de la base ouvrait
 * l'écran d'erreur, ou laissait une rafale de photos bloquée sur « Enregistrement… » (appli HACCP, tour 222).
 */
export const envoiPerdu = (e: unknown): boolean => estCoupureReseau(e) || serveurEnPanne(e);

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
 * Enveloppe une action de formulaire : une coupure ou une panne d'ALTAIR devient un message ; un refus d'accès, une nouvelle
 * version et les redirections passent.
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
      if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(REPONSE_FORMULAIRE, { detail: r }));
      return r?.status === "error" ? garder(r) : r;
    } catch (e) {
      if (envoiPerdu(e)) {
        if (cle) finEnvoi(cle, true);
        const message = (await fichierChange(f.values())) ?? selonPanne(e, MESSAGE_COUPURE);
        return garder({ ...s, status: "error", message });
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

/** Un navigateur finit par abandonner une requête sans réponse (1 à 5 minutes) : au-delà, on n'attend plus la précédente. */
const ABANDON_MS = 6 * 60_000;
let fond: Promise<void> | null = null;
const rien = () => {};
/**
 * Envoi répété tout seul (panier partagé, saisies gardées hors ligne). Next fait partir les actions une par une : sur un Wi-Fi
 * sans internet, chaque essai s'ajoutait à la file. Au retour du réseau, plus de cent appels partaient à la suite et le geste
 * de la personne attendait derrière. Ici, un nouvel essai ne part jamais tant que le précédent n'a pas de réponse : il attend
 * jusqu'à `ms`, puis compte comme une coupure.
 */
export async function enFond<R>(envoi: () => Promise<R>, ms: number): Promise<R> {
  const limite = Date.now() + ms;
  while (fond) await avecDelai(fond, Math.max(0, limite - Date.now()));
  const p = envoi();
  const fini: Promise<void> = avecDelai(p, ABANDON_MS)
    .then(rien, rien)
    .then(() => {
      if (fond === fini) fond = null;
    });
  fond = fini;
  return avecDelai(p, ms);
}

/** Même garde pour un geste sans formulaire (glisser un shift, valider des heures) : rien n'a changé, il suffit de refaire. */
export const GESTE_COUPURE = "Pas de connexion : rien n'a été changé. Vérifiez le réseau, puis recommencez.";
export const GESTE_MUET = versionMuette(GESTE_COUPURE);
/** L'envoi n'a pas atteint ALTAIR, réseau ou redémarrage : la page peut tout garder (mot de passe, photo, lignes cochées). */
export const estMessageCoupure = (m: string | null | undefined) =>
  m === MESSAGE_COUPURE || m === MESSAGE_MUET || m === GESTE_COUPURE || m === GESTE_MUET;
/** Bouton seul (« Fini », « Jeté ») : rien n'est gardé, il faut le retoucher. « Votre saisie est gardée » disait l'inverse. */
export const messageBouton = (m: string | null) =>
  m === MESSAGE_COUPURE ? ENVOI_COUPURE : m === MESSAGE_MUET ? ENVOI_MUET : m;
export const gesteSansCoupure = <R extends { ok: boolean }>(envoi: Promise<R>) =>
  envoi.catch((e: unknown): { ok: false; message: string } => {
    if (envoiPerdu(e)) return { ok: false, message: selonPanne(e, GESTE_COUPURE) };
    throw e;
  });

/**
 * Même garde pour une action qui renvoie son propre type d'erreur (`{ ok: false, error }`, `{ status: "error" }`…) :
 * une coupure rend `siCoupure`, la saisie reste à l'écran (audit Achats du 23/12, signalé par le chantier RH). Ses textes
 * « Pas de connexion… » deviennent « ALTAIR n'a pas répondu… » quand c'est ALTAIR qui redémarre (tour 38).
 * `envoye` : le formulaire envoyé, s'il porte un fichier (voir `fichierChange`).
 */
export const envoiSansCoupure = <R>(envoi: Promise<R>, siCoupure: R, envoye?: FormData): Promise<R> =>
  envoi.catch(async (e: unknown) => {
    if (!envoiPerdu(e)) throw e;
    const change = envoye ? await fichierChange(envoye.values()) : null;
    if (
      (!change && !serveurMuet(e) && !serveurEnPanne(e)) ||
      !siCoupure ||
      typeof siCoupure !== "object" ||
      Array.isArray(siCoupure)
    )
      return siCoupure;
    return Object.fromEntries(
      Object.entries(siCoupure).map(([k, v]) => [
        k,
        change && v === MESSAGE_COUPURE ? change : typeof v === "string" ? selonPanne(e, v) : v,
      ]),
    ) as R;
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
      if (envoiPerdu(e)) return { ...(garde ? garde(s, f) : s), error: selonPanne(e, MESSAGE_COUPURE) };
      throw e;
    }
  };

/**
 * Morceau d'un envoi lourd (vidéo, PDF) : trois essais espacés, une coupure de 4G de quelques secondes n'arrête pas tout.
 * À réserver aux envois que le serveur peut recevoir deux fois sans doublon. `refaire` : réponse qui mérite un autre essai.
 */
export async function avecReprises<R>(
  essai: () => Promise<R>,
  refaire: (r: R) => boolean = () => false,
  pause = 2000,
): Promise<R> {
  for (let n = 1; ; n++) {
    try {
      const r = await essai();
      if (n >= 3 || !refaire(r)) return r;
    } catch (e) {
      if (!estCoupureReseau(e) || n >= 3) throw e;
    }
    await new Promise((ok) => setTimeout(ok, n * pause));
  }
}
