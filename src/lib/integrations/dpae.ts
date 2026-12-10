/**
 * Connecteur « API DPAE » de l'URSSAF (v0.300) : mode TEST seulement, l'envoi réel est verrouillé dans le code.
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
 * Identifiants : uniquement dans .env.local du serveur (DPAE_URSSAF_SIRET, DPAE_URSSAF_NOM, DPAE_URSSAF_PRENOM,
 * DPAE_URSSAF_MOTDEPASSE), jamais dans le dépôt ni dans la base, jamais demandés en conversation.
 * Aucun appel n'a encore été fait : la forme exacte de l'AEE DPAE (balise de l'identifiant du flux) sera confirmée au premier test.
 */

export const DPAE_API = {
  authUrl: "https://mon.urssaf.fr/authentifier_dpae",
  depositUrl: "https://depot.dpae-edi.urssaf.fr/deposer-dsn/1.0/",
  consultationUrl: "https://consultation.dpae-edi.urssaf.fr",
  downloadUrl: "https://telechargement.dpae-edi.urssaf.fr",
  service: "25",
  guide: "https://www.dpae-edi.urssaf.fr/5492-DPAE-Guide-ImplementationAPI-Oct2021.pdf",
  faq: "https://www.dpae-edi.urssaf.fr/5493-API-DPAE-FAQ.pdf",
  checkedOn: "2026-12-10",
  /** Dépôt manuel (repli) : service DPAE de net-entreprises.fr ou urssaf.fr. */
  manualUrl: "https://www.net-entreprises.fr/",
} as const;

/**
 * Verrou de l'envoi réel (indicateur 120). Il reste à false tant que le porteur n'a pas validé les tests et donné son accord
 * pour le lot « envoi réel » : aucune variable d'environnement ne peut le lever.
 */
export const DPAE_REAL_SENDING_UNLOCKED = false as const;

export type DpaeTransportStatus =
  | { mode: "preparation"; reason: string }
  | { mode: "test"; reason: string };

export interface DpaeCredentials { siret: string; nom: string; prenom: string; motdepasse: string }

/** Identifiants de l'abonné urssaf.fr lus dans l'environnement du serveur, ou null s'ils sont incomplets. */
export function dpaeCredentials(env: Record<string, string | undefined> = process.env): DpaeCredentials | null {
  const siret = env.DPAE_URSSAF_SIRET?.replace(/\s/g, "") ?? "";
  const nom = env.DPAE_URSSAF_NOM?.trim() ?? "";
  const prenom = env.DPAE_URSSAF_PRENOM?.trim() ?? "";
  const motdepasse = env.DPAE_URSSAF_MOTDEPASSE ?? "";
  if (!/^\d{14}$/.test(siret) || !nom || !prenom || !motdepasse) return null;
  return { siret, nom, prenom, motdepasse };
}

/** Mode d'envoi : « test » dès que les identifiants sont posés sur le serveur ; jamais « réel » (verrou ci-dessus). */
export function dpaeTransportStatus(env: Record<string, string | undefined> = process.env): DpaeTransportStatus {
  if (!dpaeCredentials(env)) return { mode: "preparation", reason: "Envoi par l'API de l'URSSAF pas encore relié : ALTAIR prépare la déclaration, vous la déposez en ligne." };
  return { mode: "test", reason: "API de l'URSSAF reliée en mode test : une DPAE de test est contrôlée par l'URSSAF mais n'enregistre aucune embauche. La déclaration réelle se dépose encore en ligne." };
}

export class DpaeApiError extends Error {
  constructor(message: string, readonly status?: number) { super(message); }
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
const UA = "Client-DPAE (ALTAIR)";

const xmlEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Corps de la requête d'authentification (format API DSN, service 25). */
export function authBody(c: DpaeCredentials): string {
  return `<identifiants><siret>${xmlEsc(c.siret)}</siret><nom>${xmlEsc(c.nom)}</nom><prenom>${xmlEsc(c.prenom)}</prenom><motdepasse>${xmlEsc(c.motdepasse)}</motdepasse><service>${DPAE_API.service}</service></identifiants>`;
}

/** Jeton de session : le corps de la réponse, en base 64. */
export async function authenticate(c: DpaeCredentials, fetchFn: Fetch = fetch): Promise<string> {
  const r = await fetchFn(DPAE_API.authUrl, { method: "POST", headers: { "Content-Type": "application/xml", "User-Agent": UA }, body: authBody(c) });
  if (r.status === 401 || r.status === 403) throw new DpaeApiError("Identifiants URSSAF refusés (SIRET, nom, prénom ou mot de passe de l'abonné urssaf.fr), ou compte bloqué.", r.status);
  if (!r.ok) throw new DpaeApiError(`Authentification URSSAF impossible (code ${r.status}).`, r.status);
  const token = (await r.text()).trim();
  if (!token) throw new DpaeApiError("Réponse d'authentification vide.");
  return token;
}

const authHeader = (token: string) => `DSNLogin jeton=${token}`;

/** Identifiant du flux dans un AEE ou un avis de rejet (balise idflux ou id de flux ; forme à confirmer au premier test). */
export function extractFluxId(xml: string): string | null {
  const m = xml.match(/<(?:\w+:)?(?:idflux|idFlux|id_flux|identifiant_flux|IdFluxDPAE)>\s*([0-9A-Za-z._-]{1,50})\s*</)
    ?? xml.match(/\b(?:idflux|idFlux|id_flux|IdFluxDPAE)\s*=\s*"([0-9A-Za-z._-]{1,50})"/)
    ?? xml.match(/<flux>\s*<id>\s*([0-9A-Za-z._-]{1,50})\s*<\/id>/);
  return m?.[1] ?? null;
}

export interface DpaeDepositResult { accepted: boolean; fluxId: string | null; status: number; body: string }

/** Dépôt d'un fichier DPAE. 200 = accusé d'enregistrement électronique (AEE), 422 = avis de rejet. */
export async function deposit(token: string, file: Uint8Array, fetchFn: Fetch = fetch): Promise<DpaeDepositResult> {
  const r = await fetchFn(DPAE_API.depositUrl, { method: "POST", headers: { Authorization: authHeader(token), "Content-Type": "text/plain", "User-Agent": UA }, body: file as unknown as BodyInit });
  const body = await r.text();
  if (r.status === 401) throw new DpaeApiError("Session URSSAF expirée.", 401);
  if (r.status !== 200 && r.status !== 422) throw new DpaeApiError(`Dépôt refusé par l'URSSAF (code ${r.status}).`, r.status);
  return { accepted: r.status === 200, fluxId: extractFluxId(body), status: r.status, body };
}

export interface DpaeReturn { nature: string; statut: string; id: string | null; url: string | null; publication: string | null }
const RETURN_LABEL: Record<string, string> = { "10": "Accusé d'enregistrement électronique (ou avis de rejet)", "11": "Certificat de conformité (ou bilan d'anomalies)", "20": "Bilan d'identification du salarié", "41": "Accusé de réception de la DPAE" };
export const dpaeReturnLabel = (nature: string) => RETURN_LABEL[nature] ?? `Retour ${nature}`;

/** Liste des retours d'un flux (format <retours><flux><retour>…). */
export function parseReturns(xml: string): DpaeReturn[] {
  const pick = (block: string, t: string) => block.match(new RegExp(`<${t}>\\s*([\\s\\S]*?)\\s*</${t}>`))?.[1]?.replace(/\s+/g, "") ?? null;
  return [...xml.matchAll(/<retour>([\s\S]*?)<\/retour>/g)].map((m) => m[1] ?? "").map((b) => ({
    nature: pick(b, "nature") ?? "", statut: pick(b, "statut") ?? "", id: pick(b, "id"), url: pick(b, "url"), publication: pick(b, "publication"),
  }));
}

export async function listReturns(token: string, fluxId: string, fetchFn: Fetch = fetch): Promise<DpaeReturn[]> {
  if (!/^[0-9A-Za-z._-]{1,50}$/.test(fluxId)) throw new DpaeApiError("Identifiant de flux invalide.");
  const r = await fetchFn(`${DPAE_API.consultationUrl}/lister-retours-flux/1.0/${fluxId}`, { headers: { Authorization: authHeader(token), "User-Agent": UA } });
  if (r.status === 401) throw new DpaeApiError("Session URSSAF expirée.", 401);
  if (!r.ok) throw new DpaeApiError(`Consultation des retours impossible (code ${r.status}).`, r.status);
  return parseReturns(await r.text());
}

/** Téléchargement d'un retour : seulement sur le domaine de téléchargement de l'URSSAF. */
export async function downloadReturn(token: string, url: string, fetchFn: Fetch = fetch): Promise<Uint8Array> {
  if (!url.startsWith(`${DPAE_API.downloadUrl}/`)) throw new DpaeApiError("Adresse de retour inattendue : téléchargement refusé.");
  const r = await fetchFn(url, { headers: { Authorization: authHeader(token), "User-Agent": UA } });
  if (!r.ok) throw new DpaeApiError(`Téléchargement du retour impossible (code ${r.status}).`, r.status);
  return new Uint8Array(await r.arrayBuffer());
}
