/**
 * Connecteur « API DPAE » de l'URSSAF (v0.338 : envoi sur clic confirmé).
 *
 * Sources lues le 10/12/2026 (PDF officiels) :
 *  - Guide d'implémentation API DPAE (oct. 2021) https://www.dpae-edi.urssaf.fr/5492-DPAE-Guide-ImplementationAPI-Oct2021.pdf :
 *    authentification https://mon.urssaf.fr/authentifier_dpae, dépôt https://depot.dpae-edi.urssaf.fr/deposer-dsn/1.0/,
 *    retours https://consultation.dpae-edi.urssaf.fr et https://telechargement.dpae-edi.urssaf.fr (rétention 3 mois).
 *  - FAQ API DPAE (10/2023) https://www.dpae-edi.urssaf.fr/5493-API-DPAE-FAQ.pdf : pas d'inscription à l'API pour une entreprise,
 *    identifiants de l'abonné urssaf.fr (SIRET, nom, prénom, mot de passe), service 25 (concentrateur : 98, inscription par
 *    e-mail à api-dpae@acoss.fr). Pas d'environnement de test séparé : un dépôt de test se fait sur la production avec
 *    l'indicateur 1 (XML). Retours : 10 AEE/ARE, 11 certificat de conformité ou bilan d'anomalies, 20 BIS, 41 AR de la DPAE.
 *  - Guide API DSN v6.9 (04/09/2026, net-entreprises.fr), sur lequel l'API DPAE est calquée : requête <identifiants> en XML,
 *    jeton dans le corps de la réponse, en-tête « Authorization: DSNLogin jeton=… », 401 = s'authentifier de nouveau,
 *    réponse du dépôt 200 (AEE) ou 422 (avis de rejet), liste des retours <retours><flux><id>…<retour><nature>…<url>.
 *
 * Deux façons de s'authentifier :
 *  - la société avec son propre abonné urssaf.fr (service 25, jeton « DSNLogin jeton=… ») ;
 *  - ALTAIR comme CONCENTRATEUR (abonné créé par l'URSSAF le 22/12/2026, service 98) pour les restaurants qui l'ont autorisé :
 *    le SIRET du concentrateur sert à obtenir le jeton, puis chaque appel porte « DSNLogin concentrateur={jeton},
 *    declarant={base 64 de siret;nom;prenom} », sur le port 8443 pour le dépôt, la consultation et le téléchargement
 *    (réponse de l'assistance DPAE API du 21/12/2026 pour le port ; guide API DPAE relu le 22/12/2026 pour le port,
 *    guide API DSN v6.10 du 18/12/2026, § 2.4, pour l'en-tête). La recherche par flux et le téléchargement ne portent que le jeton.
 *    Le déclarant doit être inscrit aux services en ligne de l'URSSAF, à ce SIRET et à ce nom ; nom et prénom sans accents.
 * Le corps du dépôt part compressé (« Content-Encoding: gzip », guide API DPAE § 2.1).
 * Un dépôt d'essai ne reçoit que les retours 10 et 11 (certificat de conformité ou bilan d'anomalies), jamais le 41.
 *
 * Identifiants du concentrateur : uniquement dans l'environnement du serveur (DPAE_URSSAF_SIRET, DPAE_URSSAF_NOM,
 * DPAE_URSSAF_PRENOM, DPAE_URSSAF_MOTDEPASSE), jamais dans le dépôt ni dans la base, jamais demandés en conversation.
 * Aucun appel n'a encore été fait : la forme exacte de l'AEE DPAE (balise de l'identifiant du flux) sera confirmée au premier test.
 */
import { appelExterne } from "@/lib/http/appel-externe";
import { gzipSync } from "node:zlib";

export const DPAE_API = {
  authUrl: "https://mon.urssaf.fr/authentifier_dpae",
  depositUrl: "https://depot.dpae-edi.urssaf.fr/deposer-dsn/1.0/",
  consultationUrl: "https://consultation.dpae-edi.urssaf.fr",
  downloadUrl: "https://telechargement.dpae-edi.urssaf.fr",
  service: "25",
  /** Concentrateur : autre service, et port 8443 partout sauf l'authentification. */
  concentrateurService: "98",
  concentrateurPort: "8443",
  guide: "https://www.dpae-edi.urssaf.fr/5492-DPAE-Guide-ImplementationAPI-Oct2021.pdf",
  faq: "https://www.dpae-edi.urssaf.fr/5493-API-DPAE-FAQ.pdf",
  checkedOn: "2026-12-10",
  /** Dépôt manuel (repli) : service DPAE de net-entreprises.fr ou urssaf.fr. */
  manualUrl: "https://www.net-entreprises.fr/",
} as const;

export type DpaeTransportStatus =
  { mode: "preparation"; reason: string } | { mode: "api"; test: boolean; reason: string };

export interface DpaeCredentials {
  siret: string;
  nom: string;
  prenom: string;
  motdepasse: string;
  /** Présent = envoi par le concentrateur ALTAIR au nom de cet employeur (qui l'a autorisé). */
  declarant?: DpaeDeclarant;
}

export interface DpaeDeclarant {
  siret: string;
  nom: string;
  prenom: string;
}

/** Session ouverte : les en-têtes d'autorisation (dépôt au nom d'un déclarant, puis lecture des retours), et si les appels suivants passent par le port concentrateur. */
export interface DpaeSession {
  authorization: string;
  depositAuthorization: string;
  concentrateur: boolean;
}

/** Identifiants de l'abonné concentrateur d'ALTAIR lus dans l'environnement du serveur, ou null s'ils sont incomplets. */
export function dpaeCredentials(env: Record<string, string | undefined> = process.env): DpaeCredentials | null {
  // Valeur en clair (.env.local) ou en base64 (_B64, posée par le déploiement depuis les secrets GitHub).
  const read = (k: string) => {
    const b = env[`${k}_B64`]?.trim();
    return b ? Buffer.from(b, "base64").toString("utf8") : (env[k] ?? "");
  };
  const siret = env.DPAE_URSSAF_SIRET?.replace(/\s/g, "") ?? "";
  const nom = read("DPAE_URSSAF_NOM").trim();
  const prenom = read("DPAE_URSSAF_PRENOM").trim();
  const motdepasse = read("DPAE_URSSAF_MOTDEPASSE");
  if (!/^\d{14}$/.test(siret) || !nom || !prenom || !motdepasse) return null;
  return { siret, nom, prenom, motdepasse };
}

/**
 * Mode d'envoi (v0.338, demande de Jonas du 11/12/2026 : « seulement le bouton d'envoyer la DPAE ») :
 * identifiants posés sur le serveur = envoi par l'API. Sans DPAE_URSSAF_TEST=non, l'indicateur de test (1) part (essai) :
 * l'URSSAF contrôle sans rien enregistrer. Chaque envoi réel part d'un clic confirmé sur « Envoyer la DPAE ».
 */
export function dpaeTransportStatus(env: Record<string, string | undefined> = process.env): DpaeTransportStatus {
  if (!dpaeCredentials(env))
    return {
      mode: "preparation",
      reason: "Envoi par l'API de l'URSSAF pas encore relié sur le serveur (identifiants du concentrateur à poser).",
    };
  // RHP-21 (v0.597) : essai par défaut dans le code aussi ; seul DPAE_URSSAF_TEST=non (posé par deploy.sh quand le secret
  // DPAE_URSSAF_MODE vaut « reel ») envoie pour de vrai.
  const test = env.DPAE_URSSAF_TEST !== "non";
  return {
    mode: "api",
    test,
    reason: test
      ? "API de l'URSSAF reliée en mode ESSAI : la DPAE est contrôlée par l'URSSAF mais aucune embauche n'est enregistrée."
      : "API de l'URSSAF reliée : la DPAE part directement à l'URSSAF et l'accusé de réception se range seul dans le dossier du salarié.",
  };
}

export class DpaeApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
/**
 * Délai maximal par appel (v0.866). L'envoi se fait dans une transaction que PostgreSQL coupe après 60 s d'attente :
 * connexion et dépôt ensemble doivent finir avant, sinon une DPAE partie ne serait pas notée comme envoyée.
 */
const URSSAF_TIMEOUT_MS = 25_000;
const urssafFetch: Fetch = (url, init) =>
  appelExterne(url, { ...init, signal: AbortSignal.timeout(URSSAF_TIMEOUT_MS) });
/** Coupure ou délai dépassé : message clair au lieu d'une erreur technique. */
async function reach<T>(message: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch {
    throw new DpaeApiError(message);
  }
}
const UNREACHABLE = "L'URSSAF ne répond pas pour le moment : réessayez dans quelques minutes.";
const UA = "Client-DPAE (ALTAIR/1.0; ALTAIR)";

const xmlEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Corps de la requête d'authentification (format API DSN) : service 98 pour le concentrateur, 25 pour une société. */
export function authBody(c: DpaeCredentials): string {
  return `<identifiants><siret>${xmlEsc(c.siret)}</siret><nom>${xmlEsc(c.nom)}</nom><prenom>${xmlEsc(c.prenom)}</prenom><motdepasse>${xmlEsc(c.motdepasse)}</motdepasse><service>${c.declarant ? DPAE_API.concentrateurService : DPAE_API.service}</service></identifiants>`;
}

const noAccents = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** Ouvre une session : le jeton est le corps de la réponse, en base 64. Ne déclare rien. */
export async function authenticate(c: DpaeCredentials, fetchFn: Fetch = urssafFetch): Promise<DpaeSession> {
  const r = await reach(UNREACHABLE, () =>
    fetchFn(DPAE_API.authUrl, {
      method: "POST",
      headers: { "Content-Type": "application/xml", "User-Agent": UA },
      body: authBody(c),
    }),
  );
  if (r.status === 401 || r.status === 403)
    throw new DpaeApiError(
      "Identifiants URSSAF refusés (SIRET, nom, prénom ou mot de passe de l'abonné urssaf.fr), ou compte bloqué.",
      r.status,
    );
  if (!r.ok) throw new DpaeApiError(`Authentification URSSAF impossible (code ${r.status}).`, r.status);
  const token = (await r.text()).trim();
  if (!token) throw new DpaeApiError("Réponse d'authentification vide.");
  if (!c.declarant) {
    const authorization = `DSNLogin jeton=${token}`;
    return { authorization, depositAuthorization: authorization, concentrateur: false };
  }
  const d = c.declarant;
  const id = Buffer.from(`${d.siret};${noAccents(d.nom)};${noAccents(d.prenom)}`, "utf8").toString("base64");
  const authorization = `DSNLogin concentrateur=${token}`;
  return { authorization, depositAuthorization: `${authorization},declarant=${id}`, concentrateur: true };
}

/** Même adresse, sur le port 8443 pour une session de concentrateur. */
export function dpaeUrl(url: string, s: DpaeSession): string {
  return s.concentrateur
    ? url.replace(/^(https:\/\/[^/:]+)(?::\d+)?(?=\/|$)/, `$1:${DPAE_API.concentrateurPort}`)
    : url;
}

/** Identifiant du flux dans un AEE ou un avis de rejet (balise idflux ou id de flux ; forme à confirmer au premier test). */
export function extractFluxId(xml: string): string | null {
  const m =
    xml.match(/<(?:\w+:)?(?:idflux|idFlux|id_flux|identifiant_flux|IdFluxDPAE)>\s*([0-9A-Za-z._-]{1,50})\s*</) ??
    xml.match(/\b(?:idflux|idFlux|id_flux|IdFluxDPAE)\s*=\s*"([0-9A-Za-z._-]{1,50})"/) ??
    xml.match(/<flux>\s*<id>\s*([0-9A-Za-z._-]{1,50})\s*<\/id>/);
  return m?.[1] ?? null;
}

export interface DpaeDepositResult {
  accepted: boolean;
  fluxId: string | null;
  status: number;
  body: string;
}

/** Dépôt d'un fichier DPAE. 200 = accusé d'enregistrement électronique (AEE), 422 = avis de rejet. */
export async function deposit(
  session: DpaeSession,
  file: Uint8Array,
  fetchFn: Fetch = urssafFetch,
): Promise<DpaeDepositResult> {
  const { r, body } = await reach(
    "L'URSSAF n'a pas répondu à temps : la DPAE est peut-être déjà partie. Vérifiez sur net-entreprises.fr avant de la renvoyer.",
    async () => {
      const r = await fetchFn(dpaeUrl(DPAE_API.depositUrl, session), {
        method: "POST",
        headers: {
          Authorization: session.depositAuthorization,
          "Content-Type": "text/plain",
          "Content-Encoding": "gzip",
          "User-Agent": UA,
        },
        body: new Uint8Array(gzipSync(file)) as unknown as BodyInit,
      });
      return { r, body: await r.text() };
    },
  );
  if (r.status === 401) throw new DpaeApiError("Session URSSAF expirée.", 401);
  if (r.status !== 200 && r.status !== 422)
    throw new DpaeApiError(`Dépôt refusé par l'URSSAF (code ${r.status}).`, r.status);
  return { accepted: r.status === 200, fluxId: extractFluxId(body), status: r.status, body };
}

export interface DpaeReturn {
  nature: string;
  statut: string;
  id: string | null;
  url: string | null;
  publication: string | null;
}

/** Liste des retours d'un flux (format <retours><flux><retour>…). */
export function parseReturns(xml: string): DpaeReturn[] {
  const pick = (block: string, t: string) =>
    block.match(new RegExp(`<${t}>\\s*([\\s\\S]*?)\\s*</${t}>`))?.[1]?.replace(/\s+/g, "") ?? null;
  return [...xml.matchAll(/<retour>([\s\S]*?)<\/retour>/g)]
    .map((m) => m[1] ?? "")
    .map((b) => ({
      nature: pick(b, "nature") ?? "",
      statut: pick(b, "statut") ?? "",
      id: pick(b, "id"),
      url: pick(b, "url"),
      publication: pick(b, "publication"),
    }));
}

export async function listReturns(
  session: DpaeSession,
  fluxId: string,
  fetchFn: Fetch = urssafFetch,
): Promise<DpaeReturn[]> {
  if (!/^[0-9A-Za-z._-]{1,50}$/.test(fluxId)) throw new DpaeApiError("Identifiant de flux invalide.");
  const r = await fetchFn(dpaeUrl(`${DPAE_API.consultationUrl}/lister-retours-flux/1.0/${fluxId}`, session), {
    headers: { Authorization: session.authorization, "User-Agent": UA },
  });
  if (r.status === 401) throw new DpaeApiError("Session URSSAF expirée.", 401);
  if (!r.ok) throw new DpaeApiError(`Consultation des retours impossible (code ${r.status}).`, r.status);
  return parseReturns(await r.text());
}

/** Téléchargement d'un retour : seulement sur le domaine de téléchargement de l'URSSAF. */
export async function downloadReturn(
  session: DpaeSession,
  url: string,
  fetchFn: Fetch = urssafFetch,
): Promise<Uint8Array> {
  if (
    !url.startsWith(`${DPAE_API.downloadUrl}/`) &&
    !url.startsWith(`${DPAE_API.downloadUrl}:${DPAE_API.concentrateurPort}/`)
  )
    throw new DpaeApiError("Adresse de retour inattendue : téléchargement refusé.");
  const r = await fetchFn(dpaeUrl(url, session), {
    headers: { Authorization: session.authorization, "User-Agent": UA },
  });
  if (!r.ok) throw new DpaeApiError(`Téléchargement du retour impossible (code ${r.status}).`, r.status);
  return new Uint8Array(await r.arrayBuffer());
}

/**
 * Accusé de réception de la DPAE (retour 41, format 120) : codes retour Error1 (traitement du message, 00 = correct) et
 * Error2 (données, 0 = correct, 99 = enregistrée avec une erreur sur un champ facultatif, 98 = doublon), et référence du dossier.
 * Lecture tolérante (balises XML ou zones R_… du format texte) : forme exacte à confirmer sur le premier accusé réel.
 */
export function parseDpaeAr(text: string): {
  error1: string | null;
  error2: string | null;
  reference: string | null;
  registered: boolean;
} {
  const v = (re: RegExp) => text.match(re)?.[1]?.trim() || null;
  const error1 = v(/<(?:\w+:)?FR_Contract\.Error1\.Text>\s*([^<]*)</) ?? v(/C_RET_AR_LOT\s*[=:]\s*"?(\w+)/);
  const error2 = v(/<(?:\w+:)?FR_Contract\.Error2\.Text>\s*([^<]*)</) ?? v(/C_RETOUR_AR\s*[=:]\s*"?(\w+)/);
  const reference =
    v(/<(?:\w+:)?[\w.]*(?:Reference|Dossier)[\w.]*>\s*([0-9A-Za-z/-]{4,40})\s*</) ??
    v(/R_DOSSIER\s*[=:]\s*"?([0-9A-Za-z/-]{4,40})/);
  const ok1 = error1 === null || /^0+$/.test(error1);
  const ok2 = error2 !== null ? /^(0+|99)$/.test(error2) : !!reference;
  return { error1, error2, reference, registered: ok1 && ok2 && (error2 !== null || !!reference) };
}

export const DPAE_ERROR_LABEL: Record<string, string> = {
  "1": "SIRET invalide",
  "2": "code URSSAF invalide",
  "3": "code APE invalide",
  "5": "raison sociale invalide",
  "6": "adresse invalide",
  "7": "code postal invalide",
  "8": "commune invalide",
  "31": "nom du salarié invalide",
  "32": "prénom invalide",
  "33": "date de naissance invalide",
  "34": "lieu de naissance invalide",
  "35": "date ou heure d'embauche invalide",
  "38": "numéro de sécurité sociale invalide",
  "43": "sexe invalide",
  "44": "type de contrat invalide",
  "46": "date de fin de CDD invalide",
  "47": "département de naissance invalide",
  "50": "code du service de santé au travail invalide",
  "98": "DPAE déjà enregistrée (doublon)",
  "99": "enregistrée, avec une erreur sur une donnée facultative",
};
