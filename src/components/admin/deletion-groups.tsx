import { ChevronDown } from "lucide-react";
import { pluriel } from "@/lib/format/pluriel";

const nombre = (n: number) => n.toLocaleString("fr-FR");

/** Total en tête de « Ce qui sera effacé », avec l'espace des milliers. */
export const totalEfface = (n: number) => `${pluriel(nombre(n), "élément")} au total`;

/**
 * Données effacées avec un établissement ou une société : une ligne par famille avec son total, le détail au toucher.
 * Tout déplié, il fallait parcourir quatre écrans de téléphone avant d'atteindre l'archive et la confirmation (C07-120).
 */
export function DeletionGroups({
  groups,
}: {
  groups: readonly {
    key: string;
    label: string;
    total: number;
    items: readonly { table: string; label: string; count: number }[];
  }[];
}) {
  return (
    <ul className="divide-y divide-border border-y border-border text-sm">
      {groups.map((g) => (
        <li key={g.key} data-deletion-group={g.key}>
          <details className="group">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 font-semibold text-fg [&::-webkit-details-marker]:hidden">
              <span className="min-w-0 flex-1">{g.label}</span>
              <span className="num shrink-0">{nombre(g.total)}</span>
              <ChevronDown
                aria-hidden
                className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180"
              />
            </summary>
            <ul className="space-y-1 pb-3 text-meta text-muted">
              {g.items.map((i) => (
                <li key={i.table} className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 first-letter:uppercase">{i.label}</span>
                  <span className="num shrink-0">{nombre(i.count)}</span>
                </li>
              ))}
            </ul>
          </details>
        </li>
      ))}
    </ul>
  );
}
