/**
 * Annuaire public des entreprises (API Recherche d'entreprises, recherche-entreprises.api.gouv.fr) : gratuit, sans clé ni compte.
 * Sert à remplir la fiche d'un établissement à partir de son seul SIRET (adresse, code APE, convention collective,
 * raison sociale, SIREN, dirigeant). Seul le SIRET est envoyé ; rien d'autre ne quitte ALTAIR.
 * Structure de la réponse relevée le 30/11/2026 sur un appel réel (voir INTEGRATION_REGISTRY.md, « sirene_public »).
 */
import { compactDigits, isValidSiret } from "./identifiers";

export const DIRECTORY_URL = "https://recherche-entreprises.api.gouv.fr/search";

export type DirectoryFetcher = (url: string) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export interface DirectoryRecord {
  siret: string;
  siren: string;
  legalName: string;
  /** Code de nature juridique INSEE (ex. 5499 = SARL), tel que fourni. */
  legalCategory: string | null;
  addressLine: string | null;
  postalCode: string | null;
  city: string | null;
  /** Code APE de l'établissement au format NN.NNL. */
  apeCode: string | null;
  /** Première convention collective déclarée (IDCC 4 chiffres), hors 9999 (« sans convention »). */
  idcc: string | null;
  /** Établissement fermé (état administratif « F ») : signalé, jamais masqué. */
  closed: boolean;
  /** Premier dirigeant personne physique (prénom et nom, qualité). */
  leader: { name: string; title: string | null } | null;
}

export class DirectoryError extends Error {}

type Obj = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const obj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const title = (s: string) => s.toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (_m, p: string, c: string) => p + c.toUpperCase());

/** Adresse sans le code postal ni la commune (déjà dans leurs champs). */
function streetOf(e: Obj, postal: string | null, city: string | null): string | null {
  const parts = [str(e.numero_voie), str(e.indice_repetition), str(e.type_voie), str(e.libelle_voie)].filter(Boolean);
  if (parts.length && str(e.libelle_voie)) return [parts.join(" "), str(e.complement_adresse)].filter(Boolean).join(", ");
  let a = str(e.adresse);
  if (!a) return null;
  if (postal && city) a = a.replace(new RegExp(`\\s*${postal}\\s+${city.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "i"), "");
  return a.trim() || null;
}

/** Lit la réponse de l'annuaire pour le SIRET demandé. null si aucun établissement ne porte ce SIRET. */
export function parseDirectoryResponse(json: unknown, siret: string): DirectoryRecord | null {
  for (const r of arr(obj(json)?.results)) {
    const res = obj(r);
    if (!res) continue;
    const candidates = [...arr(res.matching_etablissements), res.siege].map(obj).filter((x): x is Obj => !!x);
    const e = candidates.find((c) => str(c.siret) === siret);
    if (!e) continue;
    const postalCode = str(e.code_postal);
    const city = str(e.libelle_commune);
    const ape = str(e.activite_principale);
    const idcc = arr(e.liste_idcc).map(str).find((x): x is string => !!x && /^\d{4}$/.test(x) && x !== "9999") ?? null;
    const p = arr(res.dirigeants).map(obj).find((d) => d && str(d.type_dirigeant) === "personne physique" && str(d.nom));
    const leader = p ? { name: [str(p.prenoms)?.split(/\s+/)[0], str(p.nom)].filter(Boolean).map((x) => title(x!)).join(" "), title: str(p.qualite) } : null;
    return {
      siret, siren: str(res.siren) ?? siret.slice(0, 9),
      legalName: str(res.nom_raison_sociale) ?? str(res.nom_complet) ?? "",
      legalCategory: str(res.nature_juridique),
      addressLine: streetOf(e, postalCode, city) ? title(streetOf(e, postalCode, city)!) : null,
      postalCode, city: city ? title(city) : null,
      apeCode: ape && /^\d{2}\.\d{2}[A-Z]$/.test(ape) ? ape : null,
      idcc, closed: str(e.etat_administratif) === "F", leader,
    };
  }
  return null;
}

const defaultFetcher: DirectoryFetcher = async (url) => {
  const r = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8000), cache: "no-store" });
  return { ok: r.ok, status: r.status, json: () => r.json() };
};

/** Recherche un SIRET dans l'annuaire public. Lève DirectoryError (SIRET invalide, service indisponible). */
export async function lookupSiret(raw: string, fetcher: DirectoryFetcher = defaultFetcher): Promise<DirectoryRecord | null> {
  const siret = compactDigits(raw);
  if (!siret || !isValidSiret(siret)) throw new DirectoryError("SIRET invalide : 14 chiffres avec une clé de contrôle valide.");
  let res: Awaited<ReturnType<DirectoryFetcher>>;
  try { res = await fetcher(`${DIRECTORY_URL}?q=${siret}&page=1&per_page=5`); }
  catch { throw new DirectoryError("Annuaire des entreprises injoignable pour le moment : réessayez plus tard ou remplissez la fiche à la main."); }
  if (res.status === 429) throw new DirectoryError("Annuaire des entreprises très sollicité : réessayez dans une minute.");
  if (!res.ok) throw new DirectoryError(`Annuaire des entreprises indisponible (code ${res.status}) : réessayez plus tard.`);
  return parseDirectoryResponse(await res.json(), siret);
}
