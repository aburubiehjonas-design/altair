/**
 * Coordonnées publiques de l'inspection du travail et du service de santé au travail (v0.409, affichage obligatoire RH).
 *
 * Source : API Annuaire de l'administration (DILA, Opendatasoft Explore v2.1, jeu « api-lannuaire-administration »),
 * publique, gratuite, sans clé. Types de guichet (dictionnaire DILA du 18/12/2024) : « ddets » (DDETS, qui abrite
 * l'inspection du travail du département), « ddcspp » (DDETSPP) et « ssti » (service de santé au travail interentreprises).
 * Voir INTEGRATION_REGISTRY.md, « annuaire_administration ».
 *
 * Règles :
 * - Seuls le numéro de département (déduit du code postal de l'établissement) et, pour le service de santé au travail,
 *   le nom déjà saisi par le restaurateur sont envoyés. Aucune donnée de salarié.
 * - Réponse absente, lente (5 s) ou illisible : null, le champ reste « À compléter » (jamais de valeur inventée).
 * - Le service trouvé est celui du département : la section exacte et le nom de l'inspecteur restent à vérifier.
 * - Résultats gardés en mémoire 7 jours (échec : 1 heure) pour ne pas solliciter l'annuaire à chaque affichage.
 * - Annuaire en panne au moment de relire : les coordonnées déjà trouvées restent. Sinon trois affiches au mur repassaient
 *   « À compléter » et quittaient le dossier de contrôle le temps de la panne (C05-152).
 */
import { codePostalSerre } from "@/lib/contact";
import { appelExterne } from "@/lib/http/appel-externe";

export const ANNUAIRE_URL =
  "https://api-lannuaire.service-public.gouv.fr/api/explore/v2.1/catalog/datasets/api-lannuaire-administration/records";

export interface PublicOffice {
  name: string;
  address: string | null;
  phone: string | null;
}
export type DirectoryFetcher = (url: string) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

type Obj = Record<string, unknown>;
const str = (v: unknown) =>
  typeof v === "string" && v.trim() ? v.trim().replace(/\s+/g, " ") : typeof v === "number" ? String(v) : null;
/** L'API rend certains champs structurés sous forme de texte JSON : on accepte les deux formes. */
function jsonish(v: unknown): unknown {
  if (typeof v !== "string") return v;
  const t = v.trim();
  if (!/^[[{]/.test(t)) return v;
  try {
    return JSON.parse(t);
  } catch {
    return v;
  }
}
const first = (v: unknown): Obj | null => {
  const x = jsonish(v);
  const o = Array.isArray(x) ? x[0] : x;
  return o && typeof o === "object" && !Array.isArray(o) ? (o as Obj) : null;
};

/** Département depuis le code postal : 2 chiffres, 3 pour l'outre-mer (971 à 976), 2A ou 2B pour la Corse. */
export function departmentFromPostalCode(postal: string | null | undefined): string | null {
  const p = codePostalSerre(String(postal ?? "").trim());
  if (!/^\d{5}$/.test(p)) return null;
  if (p.startsWith("97") || p.startsWith("98")) return p.slice(0, 3);
  if (p.startsWith("20")) return Number(p) < 20200 ? "2A" : "2B";
  return p.slice(0, 2);
}

/** Lit un enregistrement de l'annuaire : nom, adresse postale sur une ligne, premier numéro de téléphone. */
export function parseOffice(rec: unknown): PublicOffice | null {
  const r = rec && typeof rec === "object" ? (rec as Obj) : null;
  const name = str(r?.nom);
  if (!r || !name) return null;
  const a = first(r.adresse);
  const street = a ? [str(a.complement1), str(a.complement2), str(a.numero_voie)].filter(Boolean).join(", ") : "";
  const town = a ? [str(a.code_postal), str(a.nom_commune)].filter(Boolean).join(" ") : "";
  const address = [street, town].filter(Boolean).join(", ") || null;
  const t = first(r.telephone ?? r.Telephone);
  return { name, address, phone: t ? str(t.valeur) : null };
}

const cache = new Map<string, { at: number; value: PublicOffice | null; failed: boolean }>();
const TTL_OK = 7 * 24 * 3600_000,
  TTL_FAIL = 3600_000;
/** Au-delà, l'écran ou l'enregistrement n'attend plus l'annuaire : sa réponse sert à la lecture suivante (C10-189). */
export const PATIENCE_ANNUAIRE = 2_000;
const enCours = new Map<string, { depuis: number; reponse: Promise<PublicOffice | null> }>();

const defaultFetcher: DirectoryFetcher = async (url) => {
  const r = await appelExterne(url, {
    headers: { Accept: "application/json", "User-Agent": "ALTAIR (logiciel de gestion de restaurant)" },
    signal: AbortSignal.timeout(5000),
    cache: "no-store",
  });
  return { ok: r.ok, status: r.status, json: () => r.json() };
};

async function query(where: string, fetcher: DirectoryFetcher): Promise<PublicOffice | null> {
  // Tests et environnements sans réseau : aucun appel (ALTAIR_PUBLIC_DIRECTORY_TRANSPORT=mock).
  if (process.env.ALTAIR_PUBLIC_DIRECTORY_TRANSPORT === "mock" && fetcher === defaultFetcher) return null;
  const hit = cache.get(where);
  if (hit && Date.now() - hit.at < (hit.value && !hit.failed ? TTL_OK : TTL_FAIL)) return hit.value;
  let lecture = enCours.get(where);
  if (!lecture) {
    const reponse = lire(where, fetcher, hit?.value ?? null).finally(() => enCours.delete(where));
    lecture = { depuis: Date.now(), reponse };
    enCours.set(where, lecture);
  }
  let minuteur: ReturnType<typeof setTimeout> | undefined;
  const connu = new Promise<PublicOffice | null>((r) => {
    // La patience se compte depuis l'appel : l'écran suivant n'attend pas deux secondes de plus.
    minuteur = setTimeout(() => r(hit?.value ?? null), Math.max(0, PATIENCE_ANNUAIRE - (Date.now() - lecture.depuis)));
  });
  return Promise.race([lecture.reponse, connu]).finally(() => clearTimeout(minuteur));
}

async function lire(where: string, fetcher: DirectoryFetcher, ancien: PublicOffice | null) {
  let value: PublicOffice | null = null,
    failed = true;
  try {
    const res = await fetcher(`${ANNUAIRE_URL}?${new URLSearchParams({ where, limit: "5" }).toString()}`);
    if (res.ok) {
      const body = (await res.json()) as { results?: unknown[] } | null;
      for (const rec of Array.isArray(body?.results) ? body!.results : []) {
        value = parseOffice(rec);
        if (value) break;
      }
      failed = !Array.isArray(body?.results);
    }
  } catch {
    failed = true;
  }
  if (failed) value = ancien;
  cache.set(where, { at: Date.now(), value, failed });
  return value;
}

const quote = (t: string) => `"${t.replace(/["\\]/g, " ").replace(/\s+/g, " ").trim()}"`;

/** Inspection du travail du département de l'établissement (DDETS ou DDETSPP), ou null. */
export function findLabourInspection(
  postalCode: string | null | undefined,
  fetcher: DirectoryFetcher = defaultFetcher,
) {
  const dep = departmentFromPostalCode(postalCode);
  if (!dep) return Promise.resolve(null);
  return query(
    `(search(pivot, "ddets") or search(pivot, "ddcspp")) and startswith(code_insee_commune, ${quote(dep)})`,
    fetcher,
  );
}

/** Service de santé au travail interentreprises dont le nom a été saisi, dans le département de l'établissement, ou null. */
export function findOccupationalHealth(
  serviceName: string | null | undefined,
  postalCode: string | null | undefined,
  fetcher: DirectoryFetcher = defaultFetcher,
) {
  const dep = departmentFromPostalCode(postalCode);
  const name = String(serviceName ?? "")
    .slice(0, 80)
    .trim();
  if (!dep || name.replace(/[^\p{L}\p{N}]/gu, "").length < 3) return Promise.resolve(null);
  return query(
    `search(pivot, "ssti") and startswith(code_insee_commune, ${quote(dep)}) and search(nom, ${quote(name)})`,
    fetcher,
  );
}
