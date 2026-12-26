import { Children, Fragment, cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { cn } from "./cn";
import { StagedRows } from "./staged-rows";

/**
 * Tableau lisible à toute largeur (audit 360° Finance, C19-008) : quand la place manque (téléphone, tablette, colonne
 * étroite), chaque ligne devient une carte où toutes les colonnes se voient, le titre de la colonne au-dessus de la valeur.
 * Avant, le montant était hors de l'écran, à droite. Le seuil dépend de la place réelle du tableau et de son nombre de
 * colonnes, pas de l'appareil ; `roomy` : contenu large, passer en cartes un cran plus tôt ; `compact` : colonnes très
 * étroites (pastilles), un cran plus tard.
 * Les titres viennent de l'en-tête du tableau : rien à répéter dans chaque page (styles : `table-cartes`, globals.css).
 * Deux colonnes ou moins, ou des lignes que ce composant ne peut pas lire : tableau ordinaire (il défile dans son cadre).
 */
const STEPS = ["@max-lg:table-cartes", "@max-3xl:table-cartes", "@max-5xl:table-cartes"];
const stepOf = (columns: number, shift: number) =>
  columns === 3
    ? shift > 0
      ? "@max-sm:table-cartes"
      : "@max-xs:table-cartes"
    : STEPS[Math.min(STEPS.length - 1, Math.max(0, (columns <= 5 ? 0 : columns <= 7 ? 1 : 2) + shift))];

/**
 * Case d'un tableau large (plus de 7 colonnes, toujours en cartes sous 1024 px) que la source ne remplit pas : la carte la
 * passe au lieu d'afficher « — » sur une ligne (C19-230). Un zéro connu reste affiché.
 */
export const hideIfEmpty = (value: string | number | boolean | null | undefined) =>
  value || value === 0 ? "" : "max-lg:[&&]:hidden!";

/** Au-delà, les lignes du bas ne partent plus deux fois avec la page. */
const LONG = 40;

type AnyProps = { children?: ReactNode; className?: string; colSpan?: number; "data-label"?: string };
/** Les lignes d'un fragment gardent la clé du fragment devant la leur : sans elle, deux groupes donnaient la même clé. */
const flat = (node: ReactNode): ReactNode[] =>
  Children.toArray(node).flatMap((c) =>
    isValidElement<AnyProps>(c) && c.type === Fragment
      ? flat(c.props.children).map((x) => (isValidElement(x) ? cloneElement(x, { key: `${c.key}/${x.key}` }) : x))
      : [c],
  );
const elements = (node: ReactNode) => flat(node).filter((c): c is ReactElement<AnyProps> => isValidElement(c));

/** Texte d'un titre de colonne, sans les icônes ni les composants. */
export function headerText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(headerText).join("");
  // Titre caché à l'œil (« Actions ») : il ne sert qu'aux lecteurs d'écran, la carte ne l'affiche pas non plus.
  if (isValidElement<AnyProps>(node) && node.props.className?.split(" ").includes("sr-only")) return "";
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
  if (cols.length < 3 || cols.some((c) => c.type !== "th" || (c.props.colSpan ?? 1) > 1)) return null;
  const rows = parts.filter((p) => p.type === "tbody" || p.type === "tfoot").flatMap((p) => elements(p.props.children));
  if (rows.some((r) => r.type !== "tr" || elements(r.props.children).some((c) => c.type !== "td" && c.type !== "th")))
    return null;
  return cols.map((c) => headerText(c.props.children).replace(/\s+/g, " ").trim());
}

function withLabels(part: ReactElement<AnyProps>, columns: string[]) {
  if (part.type !== "tbody" && part.type !== "tfoot") return part;
  const rows = elements(part.props.children).map((row) => {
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
  });
  // Long tableau : le début dans le HTML, la suite juste après l'ouverture (audit 360°, chantier 10, tour 25).
  return cloneElement(part, undefined, rows.length > LONG ? <StagedRows rows={rows} /> : rows);
}

export function PhoneTable({
  className,
  children,
  roomy = false,
  compact = false,
  ...rest
}: React.ComponentProps<"table"> & { roomy?: boolean; compact?: boolean }) {
  const columns = phoneColumns(children);
  if (!columns)
    return (
      <table className={className} {...rest}>
        {children}
      </table>
    );
  return (
    <div className="@container">
      <table
        className={cn(className, stepOf(columns.length, roomy ? 1 : compact ? -1 : 0))}
        data-phone-cards={compact ? "compact" : true}
        {...rest}
      >
        {elements(children).map((p) => withLabels(p, columns))}
      </table>
    </div>
  );
}
