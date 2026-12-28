/**
 * Établissement retenu par le bouton « Restaurant » des applications (v0.333) : relu par `loadScope` quand l'adresse ne
 * précise pas « e ». La valeur n'est prise que si elle fait partie des établissements accessibles au compte.
 */
export const ESTABLISHMENT_COOKIE = "altair_etablissement";

/** Choix retenu applicable aux établissements accessibles, sinon null. */
export function rememberedEstablishment(
  value: string | null | undefined,
  accessible: readonly string[],
): string | null {
  if (!value) return null;
  if (value === "all") return accessible.length > 1 ? "all" : null;
  return accessible.includes(value) ? value : null;
}

/** « ?e= » d'une page : un identifiant d'établissement ou « all », sinon null (rien n'est retenu). */
export function establishmentFromQuery(v: string | null): string | null {
  if (!v) return null;
  return v === "all" || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
    ? v.toLowerCase()
    : null;
}

/**
 * Lien vers un restaurant que ce compte n'ouvre pas (retiré de ses accès, supprimé, ou d'une autre société) : la page
 * montrait le sien sans le dire, et un réglage changé en suivant le lien d'un collègue allait au mauvais restaurant (C07-201).
 * Même phrase dans tous les cas : elle ne dit pas si ce restaurant existe.
 */
export function lienHorsAcces(
  recherche: string,
  accessibles: readonly { id: string; name: string }[],
  autresSocietes: boolean,
): { e: string; texte: string } | null {
  const e = new URLSearchParams(recherche).get("e");
  const id = establishmentFromQuery(e);
  if (!e || !id || id === "all" || !accessibles.length || accessibles.some((x) => x.id === id)) return null;
  const seul = accessibles.length === 1 ? accessibles[0]!.name : null;
  return {
    e,
    texte: [
      "Ce lien vise un restaurant absent de vos accès",
      autresSocietes ? ", ou rattaché à une autre de vos sociétés. " : ". ",
      seul ? `Vous voyez ici ${seul}.` : "Vérifiez le restaurant affiché avant d'enregistrer.",
    ].join(""),
  };
}

/** Choix montré par l'en-tête (« e:… ») : le restaurant de la page (« ?e= ») s'il est proposé, sinon le choix retenu. */
export function restaurantAffiche(
  e: string | null,
  retenu: string,
  proposes: readonly string[],
  ici: string | null = null,
): string {
  // « ici » (venu d'une fiche) ne remplace pas « Tous les restaurants », comme dans choixDepuisFiche.
  const page = `e:${establishmentFromQuery(e || (retenu === "e:all" ? null : ici))}`;
  return proposes.includes(page) ? page : retenu;
}

/**
 * Lien d'une page ouverte sur un restaurant précis (« ?e= ») : il reste sur ce restaurant. Sans cela, un onglet ou le fil
 * d'Ariane ramenait, sans le dire, au restaurant retenu ou au premier de la liste (C11-099). « all » n'est pas repris : la
 * page d'arrivée peut ne montrer qu'un restaurant et doit alors suivre le choix retenu.
 *
 * `cle` « ici » : le lien part d'une fiche (une panne, une commande) de ce restaurant, sans choix fait par la personne. La
 * page d'arrivée ne s'en sert que si elle devrait sinon montrer un autre restaurant (C11-101).
 */
export function resteIci(href: string, e: string | null, cle: "e" | "ici" = "e"): string {
  const ici = establishmentFromQuery(e);
  if (!ici || ici === "all" || !href.startsWith("/")) return href;
  const [, chemin = "", q = "", ancre = ""] = /^([^?#]*)(\?[^#]*)?(#.*)?$/.exec(href) ?? [];
  const deja = new URLSearchParams(q);
  if (deja.has("e") || deja.has("ici")) return href;
  return `${chemin}${q ? `${q}&` : "?"}${cle}=${ici}${ancre}`;
}

/**
 * Restaurant d'une page ouverte depuis une fiche (« ?ici= »). `choix` : celui qui remplace le restaurant retenu quand il
 * en est un autre ; « Tous les restaurants » reste le choix de la personne. `defaut` : pour une page qui n'en montre qu'un.
 */
export function choixDepuisFiche(
  ici: string | string[] | undefined,
  retenu: string | null,
  accessibles: readonly string[],
): { choix: string | null; defaut: string | null } {
  const id = typeof ici === "string" && accessibles.includes(ici) ? ici : null;
  return { choix: id && retenu && retenu !== "all" ? id : retenu, defaut: id };
}

/** En-tête Cookie avec `name=value` remplacé ou ajouté (pour que la page servie lise déjà le nouveau choix). */
export function withCookie(header: string | null, name: string, value: string): string {
  const parts = (header ?? "")
    .split(";")
    .map((x) => x.trim())
    .filter((x) => x && !x.startsWith(`${name}=`));
  return [...parts, `${name}=${value}`].join("; ");
}
