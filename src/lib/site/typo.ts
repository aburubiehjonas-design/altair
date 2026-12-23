import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";

/**
 * Espaces insécables du français sur le site public (audit 360°, chantier 09) : sans elles, un titre pouvait commencer
 * sa ligne par « : » ou laisser un guillemet seul sur un petit téléphone.
 */
const NBSP = "\u00a0";
export const fr = (s: string): string => s.replace(/ ([:;?!»])/g, `${NBSP}$1`).replace(/« /g, `«${NBSP}`);

/** Applique `fr` à tous les textes d'un contenu (objets et listes), sans changer sa forme. */
export function frDeep<T>(v: T): T {
  if (typeof v === "string") return fr(v) as T;
  if (Array.isArray(v)) return v.map((x) => frDeep(x as unknown)) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, frDeep(x)])) as T;
  return v;
}

/** Même règle dans un titre ou un chapeau écrit en JSX. */
export function frNode(node: ReactNode): ReactNode {
  return Children.map(node, (c) => {
    if (typeof c === "string") return fr(c);
    if (!isValidElement(c)) return c;
    const el = c as ReactElement<{ children?: ReactNode }>;
    return el.props.children === undefined ? el : cloneElement(el, undefined, frNode(el.props.children));
  });
}
