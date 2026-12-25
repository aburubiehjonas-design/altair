import { pluriel } from "@/lib/format/pluriel";

const nombre = (n: number) => n.toLocaleString("fr-FR");

/** Total en tête de « Ce qui sera effacé », avec l'espace des milliers. */
export const totalEfface = (n: number) => `${pluriel(nombre(n), "élément")} au total`;

/** Données effacées avec un établissement ou une société : une famille par bloc, un nombre aligné par ligne. */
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
    <ul className="grid gap-x-8 gap-y-3 text-sm sm:grid-cols-2">
      {groups.map((g) => (
        <li key={g.key} data-deletion-group={g.key}>
          <p className="flex items-baseline justify-between gap-3 border-b border-border pb-1 font-semibold text-fg">
            {g.label} <span className="num">{nombre(g.total)}</span>
          </p>
          <ul className="mt-1 space-y-1 text-meta text-muted">
            {g.items.map((i) => (
              <li key={i.table} className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 first-letter:uppercase">{i.label}</span>
                <span className="num shrink-0">{nombre(i.count)}</span>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}
