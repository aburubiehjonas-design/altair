import { Children, Fragment, cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { cn } from "./cn";

/**
 * Tableau lisible au téléphone (audit 360° Finance, C19-008) : sous 640 px, chaque ligne devient une carte où toutes les
 * colonnes se voient, le titre de la colonne au-dessus de la valeur. Avant, le montant était hors de l'écran, à droite.
 * Les titres viennent de l'en-tête du tableau : rien à répéter dans chaque page. Sur tablette et ordinateur, rien ne change.
 * Trois colonnes ou moins, ou des lignes que ce composant ne peut pas lire : tableau ordinaire (il défile dans son cadre).
 */
const CARDS =
  "max-sm:overflow-visible max-sm:[&_thead]:sr-only max-sm:[&_tbody]:block max-sm:[&_tfoot]:block max-sm:[&_tr]:grid max-sm:[&_tr]:grid-cols-2 max-sm:[&_tr]:gap-x-4 max-sm:[&_tr]:gap-y-1.5 max-sm:[&_tr]:border-b max-sm:[&_tr]:border-border max-sm:[&_tr]:py-3 max-sm:[&_tbody>tr:last-child]:border-b-0 max-sm:[&_td]:block max-sm:[&_td]:min-w-0! max-sm:[&_td]:max-w-none! max-sm:[&_td]:border-0! max-sm:[&_td]:p-0! max-sm:[&_td]:text-left! max-sm:[&_td]:whitespace-normal! max-sm:[&_td]:[overflow-wrap:anywhere] max-sm:[&_td_a]:whitespace-normal! max-sm:[&_td:first-child]:col-span-2 max-sm:[&_td:first-child]:font-medium max-sm:[&_td[colspan]]:col-span-2 max-sm:[&_td:empty]:hidden max-sm:[&_td[data-label]]:before:block max-sm:[&_td[data-label]]:before:text-xs max-sm:[&_td[data-label]]:before:font-normal max-sm:[&_td[data-label]]:before:text-muted max-sm:[&_td[data-label]]:before:content-[attr(data-label)]";

type AnyProps = { children?: ReactNode; colSpan?: number; "data-label"?: string };
const flat = (node: ReactNode): ReactNode[] =>
  Children.toArray(node).flatMap((c) =>
    isValidElement<AnyProps>(c) && c.type === Fragment ? flat(c.props.children) : [c],
  );
const elements = (node: ReactNode) => flat(node).filter((c): c is ReactElement<AnyProps> => isValidElement(c));

/** Texte d'un titre de colonne, sans les icônes ni les composants. */
export function headerText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(headerText).join("");
  if (isValidElement<AnyProps>(node)) return ` ${headerText(node.props.children)}`;
  return "";
}

/** Titres des colonnes (dernière ligne de l'en-tête), ou null si le tableau ne se prête pas aux cartes. */
export function phoneColumns(children: ReactNode): string[] | null {
  const parts = elements(children);
  if (parts.some((p) => !["thead", "tbody", "tfoot", "caption", "colgroup"].includes(String(p.type)))) return null;
  const head = parts.find((p) => p.type === "thead");
  const row = head && elements(head.props.children).at(-1);
  if (!row || row.type !== "tr") return null;
  const cols = elements(row.props.children);
  if (cols.length < 4 || cols.some((c) => c.type !== "th" || (c.props.colSpan ?? 1) > 1)) return null;
  const rows = parts.filter((p) => p.type === "tbody" || p.type === "tfoot").flatMap((p) => elements(p.props.children));
  if (rows.some((r) => r.type !== "tr" || elements(r.props.children).some((c) => c.type !== "td" && c.type !== "th")))
    return null;
  return cols.map((c) => headerText(c.props.children).replace(/\s+/g, " ").trim());
}

function withLabels(part: ReactElement<AnyProps>, columns: string[]) {
  if (part.type !== "tbody" && part.type !== "tfoot") return part;
  return cloneElement(
    part,
    undefined,
    elements(part.props.children).map((row) => {
      let col = 0;
      return cloneElement(
        row,
        undefined,
        elements(row.props.children).map((cell) => {
          const at = col;
          col += cell.props.colSpan ?? 1;
          return at > 0 && cell.type === "td" && !cell.props["data-label"] && !cell.props.colSpan && columns[at]
            ? cloneElement(cell, { "data-label": columns[at] })
            : cell;
        }),
      );
    }),
  );
}

export function PhoneTable({ className, children, ...rest }: React.ComponentProps<"table">) {
  const columns = phoneColumns(children);
  if (!columns)
    return (
      <table className={className} {...rest}>
        {children}
      </table>
    );
  return (
    <table className={cn(className, CARDS)} data-phone-cards {...rest}>
      {elements(children).map((p) => withLabels(p, columns))}
    </table>
  );
}
