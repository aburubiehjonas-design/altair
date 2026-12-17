/**
 * « Mes notes partout » v0.430 : retrouver la page du restaurant sur chaque site sans rien taper.
 *
 * Sources autorisées, sans jamais lire les pages des sites (pas de « scraping ») :
 * 1. la fiche Google reliée (API officielle Business Profile) : liens que le restaurant y a mis (réseaux sociaux,
 *    liens de réservation comme TheFork) ; ALTAIR les reconnaît à leur adresse et propose « C'est ma page » ;
 * 2. la page Facebook déjà reliée dans Réseaux sociaux (identifiant de page) ;
 * 3. sinon, un bouton « Trouver ma page » ouvre une recherche Google déjà remplie avec le nom et l'adresse de la fiche
 *    (le restaurateur clique le bon résultat et colle son adresse : un seul collage).
 * Le lien « laisser un avis » est ensuite déduit de l'adresse de la page (Tripadvisor, Facebook) : rien d'autre à saisir.
 * L'API Tripadvisor Content n'est pas utilisée : ses conditions interdisent d'afficher ses données à côté d'avis d'autres
 * sites (API Master Terms, relu le 14/12/2026), ce que fait justement cette page.
 */
import type { PlatformCode } from "./platforms";

type Other = Exclude<PlatformCode, "google">;

const HOSTS: Record<Other, RegExp> = {
  tripadvisor: /(^|\.)tripadvisor\.(fr|com|be|ch|ca|co\.uk|de|it|es|nl|pt|ie|at)$/,
  thefork: /(^|\.)(thefork\.(fr|com|be|ch|it|es|nl|pt|at|dk|se|co\.uk|com\.au)|lafourchette\.com)$/,
  facebook: /(^|\.)(facebook\.com|fb\.com)$/,
  yelp: /(^|\.)yelp\.(fr|com|be|ch|ca|co\.uk|de|it|es|nl|pt|ie|at)$/,
};
/** Domaine cherché par « Trouver ma page ». */
const SEARCH_SITE: Record<Other, string> = {
  tripadvisor: "tripadvisor.fr",
  thefork: "thefork.fr",
  facebook: "facebook.com",
  yelp: "yelp.fr",
};

function parse(raw: string): URL | null {
  const s = raw.trim();
  if (!s || s.length > 500 || /\s/.test(s)) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    return u.protocol === "https:" || u.protocol === "http:" ? u : null;
  } catch {
    return null;
  }
}

/** Plateforme d'une adresse (d'après son domaine), ou null. */
export function platformOfUrl(raw: string): Other | null {
  const u = parse(raw);
  if (!u) return null;
  const host = u.hostname.toLowerCase();
  return (Object.keys(HOSTS) as Other[]).find((k) => HOSTS[k].test(host)) ?? null;
}

/**
 * Adresse d'une page collée ou trouvée → page propre (https, sans suivi ni ancre) et lien « laisser un avis » déduit.
 * null si l'adresse n'est pas une page de cette plateforme.
 */
export function recognizePage(code: Other, raw: string): { pageUrl: string; reviewUrl: string | null } | null {
  const u = parse(raw);
  if (!u || platformOfUrl(u.href) !== code) return null;
  const host = u.hostname.toLowerCase();
  const path = u.pathname.replace(/\/+$/, "");
  if (code === "facebook") {
    const id = u.searchParams.get("id");
    if (/^\/profile\.php$/i.test(path)) {
      if (!id || !/^\d{3,30}$/.test(id)) return null;
      return {
        pageUrl: `https://www.facebook.com/profile.php?id=${id}`,
        reviewUrl: `https://www.facebook.com/profile.php?id=${id}&sk=reviews`,
      };
    }
    const base = path.replace(/\/(reviews|about|photos|posts|videos|events|menu)$/i, "");
    if (!base || base === "/" || /^\/(search|groups|watch|marketplace|login|share)(\/|$)/i.test(base)) return null;
    return { pageUrl: `https://www.facebook.com${base}`, reviewUrl: `https://www.facebook.com${base}/reviews` };
  }
  if (!path) return null;
  const pageUrl = `https://${host}${path}`;
  if (code === "tripadvisor") {
    const m = /-g(\d+)-d(\d+)/.exec(path);
    if (!m) return null; // page d'une ville ou d'une recherche, pas d'un restaurant
    return { pageUrl, reviewUrl: `https://${host}/UserReviewEdit-g${m[1]}-d${m[2]}` };
  }
  if (code === "thefork" && !/\/(restaurant|restaurante|ristorante)\//i.test(path)) return null;
  if (code === "yelp" && !/^\/biz\//i.test(path)) return null;
  return { pageUrl, reviewUrl: null };
}

/** Liens lus sur la fiche Google → première page reconnue par plateforme. */
export function pagesFromLinks(links: readonly string[] | null | undefined): Partial<Record<Other, string>> {
  const out: Partial<Record<Other, string>> = {};
  for (const l of links ?? []) {
    const code = platformOfUrl(l);
    if (!code || out[code]) continue;
    const r = recognizePage(code, l);
    if (r) out[code] = r.pageUrl;
  }
  return out;
}

/** Recherche Google déjà remplie (nom + adresse de la fiche) limitée au site de la plateforme. */
export function searchUrl(code: Other, place: { name: string | null; address: string | null }): string | null {
  const name = (place.name ?? "").trim();
  if (!name) return null;
  // Code postal et ville seulement : la rue est souvent écrite autrement sur les sites.
  const addr = (place.address ?? "").trim();
  const city = /\b\d{5}\s+[^,]+$/.exec(addr)?.[0] ?? addr;
  const q = [`"${name.replace(/"/g, "")}"`, city, `site:${SEARCH_SITE[code]}`].filter(Boolean).join(" ");
  return `https://www.google.com/search?q=${encodeURIComponent(q)}`;
}
