/**
 * Deux personnes sur la même fiche (audit 360° C07-017) : chacune renvoie tout le formulaire, la seconde effaçait donc ce que
 * la première venait de changer, sans un mot. Le formulaire joint les valeurs qu'il affichait à l'ouverture ; un champ que la
 * personne n'a pas touché garde alors la valeur enregistrée entre-temps. Aucun geste de plus, aucun message à lire.
 */
export const CHAMPS_LUS = "_lu";

/** Valeur du champ caché : ce que le formulaire affichait, champ par champ. */
export const champsLus = (values: Record<string, string | null | undefined>): string =>
  JSON.stringify(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v ?? ""])));

/** Un navigateur envoie les retours à la ligne en CRLF : une réponse de plusieurs lignes passait pour modifiée. */
const net = (v: string) => v.replace(/\r\n?/g, "\n").trim();

/** Valeurs jointes par le formulaire. Page ouverte avant ce champ, ou contenu illisible : null. */
function lireLus(f: FormData): Record<string, unknown> | null {
  const raw = f.get(CHAMPS_LUS);
  if (typeof raw !== "string") return null;
  try {
    const lus: unknown = JSON.parse(raw);
    return lus && typeof lus === "object" && !Array.isArray(lus) ? (lus as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Liste de cases à cocher : les seules que la personne a cochées ou décochées (`lus[name]` : cases cochées, séparées par « , »). */
export function casesChangees(f: FormData, name: string): string[] | null {
  const lu = lireLus(f)?.[name];
  if (typeof lu !== "string") return null;
  const avant = new Set(lu.split(",").filter(Boolean));
  const apres = new Set(f.getAll(name).map(String));
  return [...new Set([...avant, ...apres])].filter((v) => avant.has(v) !== apres.has(v));
}

/** Champs que la personne n'a pas touchés. Page ouverte avant ce champ, ou contenu illisible : aucun (comme avant). */
export function champsInchanges(f: FormData): ReadonlySet<string> {
  const lus = lireLus(f);
  if (!lus) return new Set();
  const envoye = (k: string) => {
    const v = f.get(k);
    return typeof v === "string" ? net(v) : "";
  };
  return new Set(Object.entries(lus).flatMap(([k, v]) => (typeof v === "string" && net(v) === envoye(k) ? [k] : [])));
}

/** Champs remplis à l'ouverture et vidés par la personne : elle veut les retirer. Page ouverte avant ce champ : aucun. */
export function champsVides(f: FormData): ReadonlySet<string> {
  const lus = lireLus(f) ?? {};
  return new Set(
    Object.entries(lus).flatMap(([k, v]) => {
      const envoye = f.get(k);
      return typeof v === "string" && net(v) && typeof envoye === "string" && !net(envoye) ? [k] : [];
    }),
  );
}

/** Même règle sur des valeurs déjà contrôlées (nombres, oui ou non) : la valeur enregistrée est reprise telle quelle. */
export function garder<T extends object>(
  saisie: T,
  enregistre: { readonly [K in keyof T]?: unknown } | null | undefined,
  inchanges: ReadonlySet<string>,
): T {
  if (!enregistre) return saisie;
  const out = { ...saisie };
  for (const k of Object.keys(saisie) as (keyof T & string)[])
    if (inchanges.has(k) && k in enregistre) out[k] = enregistre[k] as T[typeof k];
  return out;
}

/** La saisie, avec la valeur enregistrée pour chaque champ non touché. */
export function fusionner<T extends object>(
  saisie: T,
  enregistre: { readonly [K in keyof T]?: unknown },
  inchanges: ReadonlySet<string>,
): T {
  const out = { ...saisie };
  for (const k of Object.keys(saisie) as (keyof T & string)[])
    if (inchanges.has(k) && k in enregistre) out[k] = (enregistre[k] ?? "") as T[typeof k];
  return out;
}
