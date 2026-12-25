import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";

/**
 * Espaces insécables du français sur le site public (audit 360°, chantier 09) : sans elles, un titre pouvait commencer
 * sa ligne par « : » ou laisser un guillemet seul sur un petit téléphone.
 */
const NBSP = "\u00a0";
export const fr = (s: string): string =>
  s
    .replace(/ ([:;?!»])/g, `${NBSP}$1`)
    .replace(/« /g, `«${NBSP}`)
    // Un nombre ne se sépare jamais de son unité (« 1,5 cm », « 11 h »), ni une heure de ses minutes (« 11 h 30 »).
    .replace(/(\d) (?=(?:h|cm|mg|kg|°C|%|€)(?!\p{L}))/gu, `$1${NBSP}`)
    .replace(/(\d[ \u00a0]h) (?=\d)/g, `$1${NBSP}`);

/** Applique `fr` à tous les textes d'un contenu (objets et listes), sans changer sa forme. */
export function frDeep<T>(v: T): T {
  if (typeof v === "string") return fr(v) as T;
  if (Array.isArray(v)) return v.map((x) => frDeep(x as unknown)) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, frDeep(x)])) as T;
  return v;
}

/**
 * Petits mots composés gardés d'un seul tenant à l'écran (« e-mail », « vous-même », « tout-en-un ») : un trait d'union
 * est un point de coupure, et la ligne suivante commençait par « mail ». Réservé à l'affichage, jamais aux balises SEO.
 */
const WJ = "\u2060";
export const frShown = (s: string): string =>
  fr(s).replace(
    /(^|[^\p{L}-])(\p{L}{1,6}(?:-\p{L}{1,5}){1,2})(?![\p{L}-])/gu,
    (_, avant: string, w: string) => avant + w.replaceAll("-", `${WJ}-${WJ}`),
  );

/** Même règle dans un texte écrit en JSX. `regle` : `fr` pour un texte juridique, où une adresse doit rester copiable. */
export function frNode(node: ReactNode, regle: (s: string) => string = frShown): ReactNode {
  return Children.map(node, (c) => {
    if (typeof c === "string") return regle(c);
    if (!isValidElement(c)) return c;
    const el = c as ReactElement<{ children?: ReactNode }>;
    return el.props.children === undefined ? el : cloneElement(el, undefined, frNode(el.props.children, regle));
  });
}
